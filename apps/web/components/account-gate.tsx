"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  createAccountIdentity,
  encodeWav,
  loadAccount,
  saveAccount,
  uploadAddress,
  validateAccount,
  type LocalAccount,
} from "../lib/account";
import { Brand, Button, ErrorNotice, LoadingStage } from "./ui";

export function AccountGate({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<LocalAccount>();
  const [checking, setChecking] = useState(true);
  const [nickname, setNickname] = useState("");
  const [recording, setRecording] = useState(false);
  const [wav, setWav] = useState<Blob>();
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stopRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const stored = loadAccount();
    if (!stored) {
      setChecking(false);
      return;
    }
    setNickname(stored.nickname);
    void validateAccount(stored).then((valid) => {
      if (valid) setAccount(stored);
      setChecking(false);
    }).catch(() => setChecking(false));
  }, []);

  useEffect(() => () => {
    stopRef.current();
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const startRecording = async () => {
    setError("");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    processor.onaudioprocess = (event) => chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    source.connect(processor);
    processor.connect(context.destination);
    setRecording(true);
    let stopped = false;
    const finish = () => {
      if (stopped) return;
      stopped = true;
      processor.disconnect();
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
      const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const samples = new Float32Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        samples.set(chunk, offset);
        offset += chunk.length;
      }
      const next = encodeWav(samples, context.sampleRate);
      if (preview) URL.revokeObjectURL(preview);
      setWav(next);
      setPreview(URL.createObjectURL(next));
      setRecording(false);
    };
    stopRef.current = finish;
    window.setTimeout(finish, 3_000);
  };

  const submit = async () => {
    if (!nickname.trim() || !wav) return;
    setBusy(true);
    setError("");
    try {
      const identity = account ?? createAccountIdentity();
      const addressId = await uploadAddress(identity, wav);
      const next: LocalAccount = {
        version: 1,
        playerId: identity.playerId,
        accountToken: identity.accountToken,
        nickname: nickname.trim(),
        addressId,
      };
      saveAccount(next);
      setAccount(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить аккаунт");
    } finally {
      setBusy(false);
    }
  };

  if (checking) return <LoadingStage />;
  if (account) return <>{children}</>;

  return (
    <main className="account-onboarding">
      <section className="account-card">
        <Brand />
        <span className="eyebrow">Ваш голос за столом</span>
        <h1>Как город будет обращаться к вам?</h1>
        <p className="muted">Ник хранится только в этом браузере, а короткая запись прозвучит перед вашим словом.</p>
        <label>
          <span>Никнейм</span>
          <input value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={20} placeholder="Например, Лена" />
        </label>
        <div className="voice-recorder">
          <div>
            <strong>{recording ? "Идёт запись…" : wav ? "Обращение готово" : "Запишите имя или прозвище"}</strong>
            <small>От 0,3 до 3 секунд</small>
          </div>
          {preview && <audio controls src={preview} />}
          <Button type="button" variant="secondary" onClick={() => recording ? stopRef.current() : void startRecording()}>
            {recording ? "Остановить" : wav ? "Записать заново" : "Начать запись"}
          </Button>
        </div>
        {error && <ErrorNotice message={error} />}
        <Button onClick={() => void submit()} disabled={busy || recording || !wav || !nickname.trim()}>
          {busy ? "Сохраняем…" : "Создать аккаунт"}
        </Button>
      </section>
    </main>
  );
}
