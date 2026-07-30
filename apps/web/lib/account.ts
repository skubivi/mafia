"use client";

export type LocalAccount = {
  version: 1;
  playerId: string;
  accountToken: string;
  nickname: string;
  addressId: string;
};

const KEY = "mafia:account:v1";

export function loadAccount(): LocalAccount | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as LocalAccount | null;
    return value?.version === 1 && value.playerId && value.accountToken && value.nickname && value.addressId
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

export function saveAccount(account: LocalAccount): void {
  localStorage.setItem(KEY, JSON.stringify(account));
  window.dispatchEvent(new Event("mafia:account-changed"));
}

export function accountCredentials(account: LocalAccount) {
  return {
    playerId: account.playerId,
    accountToken: account.accountToken,
    addressId: account.addressId,
  };
}

export function apiBase(): string {
  return process.env.NEXT_PUBLIC_SOCKET_URL ?? "http://localhost:3001";
}

export function createAccountIdentity() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return {
    playerId: crypto.randomUUID(),
    accountToken: Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""),
  };
}

export async function uploadAddress(
  identity: { playerId: string; accountToken: string },
  wav: Blob,
): Promise<string> {
  const response = await fetch(`${apiBase()}/api/account/address`, {
    method: "PUT",
    headers: {
      "content-type": "audio/wav",
      "x-player-id": identity.playerId,
      "x-account-token": identity.accountToken,
    },
    body: wav,
  });
  const result = await response.json() as { addressId?: string; error?: string };
  if (!response.ok || !result.addressId) throw new Error(result.error ?? "Не удалось сохранить обращение");
  return result.addressId;
}

export async function validateAccount(account: LocalAccount): Promise<boolean> {
  const response = await fetch(`${apiBase()}/api/account/address`, {
    headers: {
      "x-player-id": account.playerId,
      "x-account-token": account.accountToken,
      "x-address-id": account.addressId,
    },
  });
  return response.ok;
}

export function encodeWav(samples: Float32Array, sourceRate: number): Blob {
  const targetRate = 24_000;
  const targetLength = Math.min(targetRate * 3, Math.round(samples.length * targetRate / sourceRate));
  const output = new Float32Array(targetLength);
  for (let index = 0; index < targetLength; index += 1) {
    const position = index * sourceRate / targetRate;
    const left = Math.floor(position);
    const right = Math.min(left + 1, samples.length - 1);
    const fraction = position - left;
    output[index] = (samples[left] ?? 0) * (1 - fraction) + (samples[right] ?? 0) * fraction;
  }
  const buffer = new ArrayBuffer(44 + output.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + output.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, output.length * 2, true);
  output.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + index * 2, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
  });
  return new Blob([buffer], { type: "audio/wav" });
}

export async function captureAddressWav(): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  processor.onaudioprocess = (event) => chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  source.connect(processor);
  processor.connect(context.destination);
  await new Promise((resolve) => window.setTimeout(resolve, 3_000));
  processor.disconnect();
  source.disconnect();
  stream.getTracks().forEach((track) => track.stop());
  const sampleRate = context.sampleRate;
  await context.close();
  const samples = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    samples.set(chunk, offset);
    offset += chunk.length;
  }
  return encodeWav(samples, sampleRate);
}
