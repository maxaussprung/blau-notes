import React, { useState } from 'react';
import { Modal, Text, TextInput, View } from 'react-native';
import { Button, DialogFrame, inputText } from './primitives';
import { useTheme } from './theme';

/**
 * A small dialog asking for one name ("New notebook…", "Rename notebook"). `onSubmit` answers with a problem in plain
 * words – shown under the field, the dialog stays – or null when done. Esc / backdrop / Cancel close it.
 */
export function PromptDialog({
  visible,
  title,
  label,
  initial = '',
  hint,
  confirmLabel,
  danger,
  onSubmit,
  onClose,
}: {
  visible: boolean;
  title: string;
  label: string;
  /** The field's text when the dialog opens. */
  initial?: string;
  /** A line under the title. */
  hint?: string;
  confirmLabel: string;
  /** The confirm button in the danger colour (e.g. typing "delete" before deleting). */
  danger?: boolean;
  onSubmit: (value: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const t = useTheme();
  const [value, setValue] = useState(initial);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  // Opening (again) starts from `initial`.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setValue(initial);
      setProblem('');
    }
  }
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await onSubmit(value);
      if (p) setProblem(p);
      else onClose();
    } catch {
      setProblem('That didn’t work. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <DialogFrame onClose={onClose} label={title} cardStyle={{ maxWidth: 400, padding: 18, gap: 10 }}>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }} accessibilityRole="header">
          {title}
        </Text>
        {!!hint && <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>{hint}</Text>}
        <TextInput
          value={value}
          onChangeText={(v) => {
            setValue(v);
            setProblem('');
          }}
          autoFocus
          selectTextOnFocus
          autoCapitalize={danger ? 'none' : undefined}
          autoCorrect={danger ? false : undefined}
          accessibilityLabel={label}
          placeholder={label}
          placeholderTextColor={t.faint}
          aria-invalid={!!problem}
          onSubmitEditing={() => void submit()}
          style={{
            color: t.text,
            borderWidth: 1,
            borderColor: problem ? t.danger : t.border,
            borderRadius: 8,
            paddingHorizontal: 12,
            paddingVertical: 10,
            fontSize: 15,
            ...inputText,
            backgroundColor: t.bg,
          }}
        />
        {!!problem && (
          <Text accessibilityLiveRegion="polite" role="alert" style={{ color: t.danger, fontSize: 13 }}>
            {problem}
          </Text>
        )}
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
          <Button label="Cancel" onPress={onClose} />
          <Button label={busy ? 'Working…' : confirmLabel} kind={danger ? 'danger' : 'primary'} onPress={() => void submit()} />
        </View>
      </DialogFrame>
    </Modal>
  );
}
