const CHUNK = 8_192;

export function encodeBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  let binary = "";
  for (let index = 0; index < bytes.byteLength; index += CHUNK) {
    const slice = bytes.subarray(index, index + CHUNK);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function decodeBase64(value: string): Uint8Array {
  if (value === "") {
    return new Uint8Array();
  }
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    out[index] = binary.charCodeAt(index);
  }
  return out;
}
