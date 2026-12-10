import React from 'react';
import { Modal, Text, View } from 'react-native';
import { Button, DialogFrame } from './primitives';
import { useTheme } from './theme';

export type Confirm = {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  /** The confirm button's look (default danger). */
  kind?: 'danger' | 'primary' | 'plain';
};

/** A small yes/no dialog for destructive actions; `confirm` null = closed. Esc / backdrop cancel. */
export function ConfirmDialog({
  confirm,
  onClose,
  fallbackFocus,
}: {
  confirm: Confirm | null;
  onClose: () => void;
  /** Where focus goes on close when the button that opened the dialog is gone (e.g. the deleted item's). */
  fallbackFocus?: () => any;
}) {
  const t = useTheme();
  return (
    <Modal visible={!!confirm} transparent animationType="fade" onRequestClose={onClose}>
      {/* Focus starts on Cancel (the first button): the safe choice for a destructive action. */}
      <DialogFrame onClose={onClose} label={confirm?.title} fallbackFocus={fallbackFocus} cardStyle={{ maxWidth: 400, padding: 18, gap: 10 }}>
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
                  kind={confirm.kind ?? 'danger'}
                  onPress={() => {
                    confirm.onConfirm();
                    onClose();
                  }}
                />
              </View>
            </>
          )}
      </DialogFrame>
    </Modal>
  );
}
