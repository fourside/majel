import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { lastTranscription, responseError, responseText } from "../signals.ts";
import styles from "./Response.module.css";

export function Response() {
  return (
    <ResponseView
      user={lastTranscription.value}
      text={responseText.value}
      error={responseError.value}
    />
  );
}

export function ResponseView({
  user,
  text,
  error,
  children,
}: {
  user: string;
  text: string | null;
  error: string | null;
  /** shown under the exchange (e.g. that MAJEL listens for a follow-up) */
  children?: ComponentChildren;
}) {
  return (
    <div class={styles.response}>
      {user && (
        <div class={styles.userRow}>
          <img class={styles.avatar} src="/images/ananuke.gif" alt="" />
          <span class={styles.marker} aria-hidden="true" />
          <div class={styles.user}>{user}</div>
        </div>
      )}
      {text && <Typewriter text={text} />}
      {error && <div class={styles.error}>{error}</div>}
      {children}
    </div>
  );
}

function Typewriter({ text }: { text: string }) {
  const { displayed, done } = useTypewriter(text);

  return (
    <div class={styles.assistant}>
      <img class={styles.avatar} src="/images/yudan_robo.gif" alt="" />
      <span class={styles.marker} aria-hidden="true" />
      <div class={`${styles.text}${done ? "" : ` ${styles.typing}`}`}>
        {displayed}
      </div>
    </div>
  );
}

interface TypewriterState {
  displayed: string;
  done: boolean;
}

function useTypewriter(text: string): TypewriterState {
  const [charIndex, setCharIndex] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevTextRef = useRef(text);

  useEffect(() => {
    if (text !== prevTextRef.current) {
      setCharIndex(0);
      prevTextRef.current = text;
    }

    timerRef.current = setInterval(() => {
      setCharIndex((prev) => {
        if (prev >= text.length) {
          clearInterval(timerRef.current!);
          timerRef.current = null;
          return prev;
        }
        return prev + 1;
      });
    }, 30);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [text]);

  return {
    displayed: text.slice(0, charIndex),
    done: charIndex >= text.length,
  };
}
