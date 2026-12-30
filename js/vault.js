// Optional portable file protection. The password never enters storage.
const utf8 = new TextEncoder(), decode = new TextDecoder('utf-8', {fatal: true});
const encode = bytes => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(out);
};
const unpack = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
export async function fileKey(password, salt) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256'},
    key, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}
export async function protect(text, password) {
  if (password.length < 12) throw new Error('Choose at least 12 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await fileKey(password, salt), utf8.encode(text));
  return JSON.stringify({format: 'pf-encrypted-v1', salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(data))});
}
export async function unlock(file, password) {
  if (file?.format !== 'pf-encrypted-v1') throw new Error('Unknown backup format');
  const iv = unpack(file.iv), salt = unpack(file.salt);
  if (iv.length !== 12 || salt.length !== 16) throw new Error('Damaged backup');
  return decode.decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv}, await fileKey(password, salt), unpack(file.data)));
}
