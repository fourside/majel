import { useEffect, useState } from "preact/hooks";
import { currentSprite } from "../signals.ts";
import { pickRandom } from "../sprite.ts";
import styles from "./Sprite.module.css";

/** ドット絵の拡大倍率（整数倍でにじませない） */
const SCALE = 2;

/** 1時間ごとにランダムなスプライトを選んで表示する */
export function Sprite() {
  useEffect(() => {
    let sprites: string[] = [];
    let current: string | null = null;
    let lastHour = new Date().getHours();

    const rotate = () => {
      current = pickRandom(sprites, current);
      currentSprite.value = current ? `/sprites/${current}` : null;
    };

    fetchSprites().then((list) => {
      sprites = list;
      rotate();
    });

    // 正時画面と同じタイミングで切り替わるよう毎秒チェックする
    const timer = setInterval(() => {
      const hour = new Date().getHours();
      if (hour !== lastHour) {
        lastHour = hour;
        rotate();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const src = currentSprite.value;
  return <SpriteView key={src ?? "none"} src={src} />;
}

export function SpriteView({ src }: { src: string | null }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  if (!src) return <div class={styles.sprite} />;

  return (
    <div class={styles.sprite}>
      <img
        key={src}
        class={styles.img}
        src={src}
        alt=""
        width={size?.w}
        height={size?.h}
        style={size ? undefined : { visibility: "hidden" }}
        onLoad={(e) => {
          const img = e.currentTarget as HTMLImageElement;
          setSize({
            w: img.naturalWidth * SCALE,
            h: img.naturalHeight * SCALE,
          });
        }}
      />
    </div>
  );
}

async function fetchSprites(): Promise<string[]> {
  try {
    const res = await fetch("/api/sprites");
    if (!res.ok) return [];
    const body = await res.json();
    return Array.isArray(body.sprites) ? body.sprites : [];
  } catch {
    return [];
  }
}
