import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { addFeedback, captureContext, FeedbackContext, FeedbackKind, KIND_LABEL } from '@/data/feedback';
import { Button } from './primitives';
import { useTheme } from './theme';

/** Quick "I just had an idea" capture, reachable from anywhere in the app. */
export function CaptureModal({ visible, route, onClose }: { visible: boolean; route: string; onClose: () => void }) {
  const t = useTheme();
  const [kind, setKind] = useState<FeedbackKind>('feature');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [ctx, setCtx] = useState<FeedbackContext | null>(null);

  useEffect(() => {
    if (visible) {
      setCtx(captureContext(route));
      setTitle('');
      setBody('');
    }
  }, [visible]);

  const save = () => {
    if (!title.trim() && !body.trim()) return onClose();
    addFeedback({ title: title || body.split('\n')[0].slice(0, 80), body, kind, context: ctx ?? captureContext(route) });
    onClose();
  };

  const input = {
    color: t.text,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: t.bg,
  } as const;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: 16 }}>
          <Pressable
            onPress={() => {}}
            style={{ backgroundColor: t.card, borderRadius: 12, padding: 18, gap: 12, width: '100%', maxWidth: 520, alignSelf: 'center' }}
          >
            <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }}>💡 Capture an idea</Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>
              Saved to Feedback in the sidebar. Export it later as a brief for a coding agent.
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {(Object.keys(KIND_LABEL) as FeedbackKind[]).map((k) => (
                <Pressable
                  key={k}
                  onPress={() => setKind(k)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: kind === k ? t.accent : t.border,
                    backgroundColor: kind === k ? t.accentSoft : 'transparent',
                  }}
                >
                  <Text style={{ color: t.text, fontSize: 13 }}>{KIND_LABEL[k]}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              autoFocus
              placeholder="What would make this better?"
              placeholderTextColor={t.faint}
              value={title}
              onChangeText={setTitle}
              onSubmitEditing={save}
              style={input}
            />
            <TextInput
              placeholder="Details (optional) – what, where, why"
              placeholderTextColor={t.faint}
              value={body}
              onChangeText={setBody}
              multiline
              style={[input, { minHeight: 90, textAlignVertical: 'top' }]}
            />
            {ctx && (
              <Text style={{ color: t.faint, fontSize: 12 }}>
                Context: {ctx.pageTitle ? `“${ctx.pageTitle}” · ` : `${ctx.route} · `}
                {ctx.platform} · {ctx.window}
              </Text>
            )}
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
              <Button label="Cancel" onPress={onClose} />
              <Button label="Save" kind="primary" onPress={save} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
