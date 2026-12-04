import { router } from 'expo-router';
import { useEffect } from 'react';
import { useShell } from '@/ui/shell';

/** Old links to /feedback: open the Feedback dialog (src/ui/FeedbackModal.tsx) over the home page. */
export default function FeedbackLink() {
  const { openFeedback } = useShell();
  useEffect(() => {
    router.replace('/');
    openFeedback();
  }, [openFeedback]);
  return null;
}
