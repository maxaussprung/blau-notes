import { Redirect } from 'expo-router';
import { store } from '@/data/store';
import { primarySpaceId } from '@/data/model';

/** `/` opens the primary (★) space's root page. */
export default function Index() {
  const space = primarySpaceId();
  const root = space ? String(store.getCell('spaces', space, 'rootPageId')) : '';
  return <Redirect href={(root ? `/page/${root}` : '/trash') as any} />;
}
