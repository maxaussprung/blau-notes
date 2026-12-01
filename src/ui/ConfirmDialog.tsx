import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { Button } from './primitives';
import { useTheme } from './theme';

export type Confirm = {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
};

/** A small yes/no dialog for destructive actions; `confirm` null = closed. Esc / backdrop cancel. */
export function ConfirmDialog({ confirm, onClose }: { confirm: Confirm | null; onClose: () => void }) {
  const t = useTheme();
  return (
    <Modal visible={!!confirm} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: 16 }}>
        <Pressable
          onPress={() => {}}
          accessibilityRole="alert"
          style={{ backgroundColor: t.card, borderRadius: 12, width: '100%', maxWidth: 400, alignSelf: 'center', padding: 18, gap: 10 }}
        >
          {confirm && (
            <>
              <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }} accessibilityRole="header">
                {confirm.title}
              </Text>
              <Text style={{ color: t.muted, fontSize: 15, lineHeight: 21 }}>{confirm.message}</Text>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                <Button label="Cancel" onPress={onClose} />
                <Button
                  label={confirm.confirmLabel}
                  kind="danger"
                  onPress={() => {
                    confirm.onConfirm();
                    onClose();
                  }}
                />
              </View>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
