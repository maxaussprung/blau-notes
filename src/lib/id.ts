const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Random, collision-resistant id (~107 bits). Safe to generate offline on any device. */
export function newId(): string {
  let id = '';
  for (let i = 0; i < 18; i++) id += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return id;
}
