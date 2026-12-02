use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Runtime};

/// Ids of the app's own menu items; the webview gets them as the "menu" event (src/lib/desktop.ts).
/// Accelerators are listed for users in src/lib/shortcuts.ts – keep that list current.
/// Undo/Redo are app items too (not the predefined ones, which only reach a focused text field):
/// the app keeps one history for all fields and hands other inputs their native undo.
const APP_ACTIONS: [&str; 6] = ["new-page", "feedback", "settings", "shortcuts", "undo", "redo"];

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
    &[&shortcuts, &sep()?, &PredefinedMenuItem::about(app, None, Some(about))?],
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
  tauri::Builder::default()
    // Lets note links open in the system browser.
    .plugin(tauri_plugin_opener::init())
    // Backups: folder picker + writing backup files.
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .menu(app_menu)
    .on_menu_event(|app, event| {
      let id = event.id().as_ref();
      if APP_ACTIONS.contains(&id) {
        let _ = app.emit("menu", id);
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
