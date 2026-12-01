import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text } from 'react-native';
import { FeedbackForm } from './FeedbackForm';
import { useTheme } from './theme';

/** "Send feedback" from anywhere (⌘⇧I, sidebar ＋, desktop menu): the same form as the Feedback screen. */
export function FeedbackModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: 16 }}>
          <Pressable
            onPress={() => {}}
            style={{ backgroundColor: t.card, borderRadius: 12, width: '100%', maxWidth: 520, maxHeight: '100%', alignSelf: 'center' }}
          >
            <ScrollView contentContainerStyle={{ padding: 18, gap: 12 }} keyboardShouldPersistTaps="handled">
              <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }} accessibilityRole="header">
                Send feedback
              </Text>
              {visible && <FeedbackForm autoFocus onOpened={onClose} onCancel={onClose} />}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
