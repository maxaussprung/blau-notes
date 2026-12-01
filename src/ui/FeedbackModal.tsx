import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Text } from 'react-native';
import { FeedbackForm } from './FeedbackForm';
import { DialogFrame } from './primitives';
import { useTheme } from './theme';

/** "Send feedback" from anywhere (⌘⇧I, sidebar ＋, desktop menu): the same form as the Feedback screen. */
export function FeedbackModal({
  visible,
  onClose,
  fallbackFocus,
}: {
  visible: boolean;
  onClose: () => void;
  /** Focus on close when the opener is gone (e.g. ＋ in the phone drawer, which closes first). */
  fallbackFocus?: () => any;
}) {
  const t = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <DialogFrame onClose={onClose} label="Send feedback" fallbackFocus={fallbackFocus} cardStyle={{ maxWidth: 520, maxHeight: '100%' }}>
            <ScrollView contentContainerStyle={{ padding: 18, gap: 12 }} keyboardShouldPersistTaps="handled">
              <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }} accessibilityRole="header">
                Send feedback
              </Text>
              {visible && <FeedbackForm autoFocus onOpened={onClose} onCancel={onClose} />}
            </ScrollView>
        </DialogFrame>
      </KeyboardAvoidingView>
    </Modal>
  );
}
