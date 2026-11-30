import { Redirect } from 'expo-router';
import { store } from '@/data/store';
import { liveSpaceIds } from '@/data/model';

export default function Index() {
  const space = liveSpaceIds()[0];
  const root = space ? String(store.getCell('spaces', space, 'rootPageId')) : '';
  return <Redirect href={(root ? `/page/${root}` : '/trash') as any} />;
}
