import { Redirect } from 'expo-router';

/** "/page" without an id: go to the start page. */
export default function PageIndex() {
  return <Redirect href="/" />;
}
