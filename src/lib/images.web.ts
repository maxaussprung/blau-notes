// Web / desktop: images are embedded as (downscaled) data URLs in the store.
// TODO(sync): move image bytes to blob storage once sync exists.
import * as ImagePicker from 'expo-image-picker';

export type PickedImage = { src: string; aspect: number };

const MAX = 1600;

function downscale(dataUrl: string): Promise<{ src: string; aspect: number }> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      const aspect = img.width / img.height || 1.5;
      const scale = Math.min(1, MAX / Math.max(img.width, img.height));
      if (scale === 1 && dataUrl.length < 1_500_000) return resolve({ src: dataUrl, aspect });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ src: canvas.toDataURL('image/jpeg', 0.85), aspect });
    };
    img.onerror = () => resolve({ src: dataUrl, aspect: 1.5 });
    img.src = dataUrl;
  });
}

async function toDataUrl(uri: string): Promise<string> {
  if (uri.startsWith('data:')) return uri;
  const blob = await (await fetch(uri)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

export async function pickImage(): Promise<PickedImage | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
  if (res.canceled || !res.assets?.length) return null;
  return downscale(await toDataUrl(res.assets[0].uri));
}

export function resolveImage(src: string): string {
  return src;
}
