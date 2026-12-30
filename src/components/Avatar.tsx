import { Cloud, Flower2, Hash, Lightbulb, MoonStar, Sprout, UserRound, Wind } from 'lucide-react';
import type { CSSProperties } from 'react';

export function Avatar({ nickname, clientId = '', self = false, className = '' }: {
  nickname: string;
  clientId?: string;
  self?: boolean;
  className?: string;
}) {
  const seed = [...clientId].reduce((sum, character) => sum + character.charCodeAt(0), 0);
  let color: string;
  let Icon;
  if (self) {
    color = 'mint';
  } else if (/薄荷|草|叶|树/.test(nickname)) {
    color = 'mint'; Icon = Sprout;
  } else if (/风|晚/.test(nickname)) {
    color = 'peach'; Icon = Wind;
  } else if (/云|鱼/.test(nickname)) {
    color = 'blue'; Icon = Cloud;
  } else if (/居民|花|今天/.test(nickname)) {
    color = 'lilac'; Icon = Flower2;
  } else {
    const colors = ['lilac', 'peach', 'blue', 'mint'];
    color = colors[seed % colors.length];
    const icons = [Flower2, Wind, Cloud, Sprout];
    Icon = icons[seed % icons.length];
  }

  return (
    <span className={`avatar avatar--${color} ${className}`} aria-hidden="true" style={{ '--avatar-tilt': `${seed % 9 - 4}deg` } as CSSProperties}>
      {self ? <span className="avatar-sixty-seven">67</span> : Icon ? <Icon size={22} strokeWidth={1.7} /> : <UserRound size={21} />}
    </span>
  );
}

export function RoomIcon({ slug, size = 18 }: { slug: string; size?: number }) {
  if (slug === 'night') return <MoonStar size={size} strokeWidth={1.7} />;
  if (slug === 'ideas') return <Lightbulb size={size} strokeWidth={1.7} />;
  return <Hash size={size} strokeWidth={1.8} />;
}
