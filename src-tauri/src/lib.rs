use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use std::sync::Mutex;
use tauri::State;
use tauri_plugin_updater::{Update, UpdaterExt};

/// Ids of the app's own menu items; the webview gets them as the "menu" event (src/lib/desktop.ts).
/// Accelerators are listed for users in src/lib/shortcuts.ts – keep that list current.
/// Undo/Redo are app items too (not the predefined ones, which only reach a focused text field):
/// the app keeps one history for all fields and hands other inputs their native undo.
const APP_ACTIONS: [&str; 7] = ["new-page", "feedback", "settings", "shortcuts", "undo", "redo", "check-updates"];

/// Whether the app has its native menu. Not on Windows: there it is a File/Edit/… bar under the title bar,
/// which the app doesn't want. Without it the webview handles the menu's shortcuts itself and Settings has
/// "Check for updates" (app/_layout.tsx, app/settings.tsx). macOS keeps its menu in the system menu bar;
/// Linux keeps its in-window bar for now – to drop that too, add `target_os = "linux"` to the list here and
/// to `hasNativeMenu` in src/lib/desktop.ts, which must say the same.
const NATIVE_MENU: bool = !cfg!(any(target_os = "windows"));

/// A newer release found by the updater (src/lib/updater.ts shows it).
#[derive(serde::Serialize)]
struct UpdateInfo {
  version: String,
  notes: Option<String>,
}

/// The update the last check found; installing uses exactly this one (the version the card shows).
#[derive(Default)]
struct PendingUpdate(Mutex<Option<Update>>);

/// Asks the release feed (plugins.updater.endpoints in tauri.conf.json) for a newer version.
#[tauri::command]
async fn check_update(app: AppHandle, pending: State<'_, PendingUpdate>) -> Result<Option<UpdateInfo>, String> {
  let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
  let info = update.as_ref().map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone() });
  *pending.0.lock().unwrap() = update;
  Ok(info)
}

/// Downloads the update found by the last check, verifies its signature, installs it and restarts.
/// Progress goes to the webview as "update-progress" (0..1). The webview saves the notes first.
#[tauri::command]
async fn install_update(app: AppHandle, pending: State<'_, PendingUpdate>) -> Result<(), String> {
  let Some(update) = pending.0.lock().unwrap().take() else {
    return Err("No update available.".into());
  };
  let mut received = 0usize;
  update
    .download_and_install(
      |chunk, total| {
        received += chunk;
        if let Some(total) = total.filter(|t| *t > 0) {
          let _ = app.emit("update-progress", received as f64 / total as f64);
        }
      },
      || {},
    )
    .await
    .map_err(|e| e.to_string())?;
  app.restart();
}

/// Standard App/File/Edit/View/Window menus (like Tauri's default) plus the app's own items.
fn app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
  let pkg = app.package_info();
  let about = AboutMetadata {
    name: Some(pkg.name.clone()),
    version: Some(pkg.version.to_string()),
    copyright: app.config().bundle.copyright.clone(),
    ..Default::default()
  };
  let new_page = MenuItem::with_id(app, "new-page", "New Page", true, Some("CmdOrCtrl+N"))?;
  let feedback = MenuItem::with_id(app, "feedback", "Send Feedback…", true, Some("CmdOrCtrl+Shift+I"))?;
  let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
  let shortcuts = MenuItem::with_id(app, "shortcuts", "Keyboard Shortcuts", true, Some("CmdOrCtrl+/"))?;
  let check_updates = MenuItem::with_id(app, "check-updates", "Check for Updates…", true, None::<&str>)?;
  let undo = MenuItem::with_id(app, "undo", "Undo", true, Some("CmdOrCtrl+Z"))?;
  let redo = MenuItem::with_id(app, "redo", "Redo", true, Some("CmdOrCtrl+Shift+Z"))?;
  let sep = || PredefinedMenuItem::separator(app);

  #[cfg(target_os = "macos")]
  let app_submenu = Submenu::with_items(
    app,
    pkg.name.clone(),
    true,
    &[
      &PredefinedMenuItem::about(app, None, Some(about))?,
      &check_updates,
      &sep()?,
      &settings,
      &sep()?,
      &PredefinedMenuItem::services(app, None)?,
      &sep()?,
      &PredefinedMenuItem::hide(app, None)?,
      &PredefinedMenuItem::hide_others(app, None)?,
      &PredefinedMenuItem::show_all(app, None)?,
      &sep()?,
      &PredefinedMenuItem::quit(app, None)?,
    ],
  )?;

  let file = Submenu::with_items(
    app,
    "File",
    true,
    &[
      &new_page,
      &feedback,
      &sep()?,
      #[cfg(not(target_os = "macos"))]
      &settings,
      #[cfg(not(target_os = "macos"))]
      &sep()?,
      &PredefinedMenuItem::close_window(app, None)?,
      #[cfg(not(target_os = "macos"))]
      &PredefinedMenuItem::quit(app, None)?,
    ],
  )?;
  let edit = Submenu::with_items(
    app,
    "Edit",
    true,
    &[
      &undo,
      &redo,
      &sep()?,
      &PredefinedMenuItem::cut(app, None)?,
      &PredefinedMenuItem::copy(app, None)?,
      &PredefinedMenuItem::paste(app, None)?,
      &PredefinedMenuItem::select_all(app, None)?,
    ],
  )?;
  let view = Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?;
  let window = Submenu::with_items(
    app,
    "Window",
    true,
    &[
      &PredefinedMenuItem::minimize(app, None)?,
      &PredefinedMenuItem::maximize(app, None)?,
      &sep()?,
      &PredefinedMenuItem::close_window(app, None)?,
    ],
  )?;
  #[cfg(target_os = "macos")]
  let help = Submenu::with_items(app, "Help", true, &[&shortcuts])?;
  #[cfg(not(target_os = "macos"))]
  let help = Submenu::with_items(
    app,
    "Help",
    true,
    &[&shortcuts, &sep()?, &check_updates, &PredefinedMenuItem::about(app, None, Some(about))?],
  )?;

  Menu::with_items(
    app,
    &[
      #[cfg(target_os = "macos")]
      &app_submenu,
      &file,
      &edit,
      &view,
      &window,
      &help,
    ],
  )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();
  // No menu set means none at all (Tauri adds a default menu only on macOS, and there one is always set).
  let builder = if NATIVE_MENU { builder.menu(app_menu) } else { builder };
  builder
    // Lets note links open in the system browser.
    .plugin(tauri_plugin_opener::init())
    // Backups: folder picker + writing backup files.
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    // Remembers folders picked in the dialog across restarts. The capability file only allows $HOME and
    // /Volumes; a backup folder elsewhere (D:\Backups, /mnt/x) is allowed by the dialog for the running
    // session only, so without this the daily backup there fails after the next launch.
    // Must come after the fs plugin.
    .plugin(tauri_plugin_persisted_scope::init())
    // Updates from GitHub Releases, signed with the key in TAURI_SIGNING_PRIVATE_KEY (see docs/desktop.md).
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(PendingUpdate::default())
    .invoke_handler(tauri::generate_handler![check_update, install_update])
    .on_menu_event(|app, event| {
      let id = event.id().as_ref();
      if APP_ACTIONS.contains(&id) {
        // Each notebook can have its own window: only the one in front acts on the menu (src/lib/desktop.ts
        // listens to its own window's events). No window in front (macOS, all minimised): the first one.
        let front = app
          .webview_windows()
          .into_iter()
          .find(|(_, w)| w.is_focused().unwrap_or(false))
          .map(|(label, _)| label)
          .unwrap_or_else(|| "main".to_string());
        let _ = app.emit_to(front.as_str(), "menu", id);
      }
    })
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
