import {el} from './dom.js';

export async function offerFile(file) {
  try {
    // On a phone the share sheet offers "Save to Files".
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({files:[file]})) {
      await navigator.share({files:[file]});
      return 'shared';
    }
  } catch (error) {
    if (error.name === 'AbortError') return null;
  }
  const url = URL.createObjectURL(file);
  el('a', {href:url,download:file.name}).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'download';
}
