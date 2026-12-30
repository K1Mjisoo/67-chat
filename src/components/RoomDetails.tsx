import { ArrowUpRight, Cloud, Link2, Sparkles, Users, X } from 'lucide-react';
import type { ChatMessage, ChatStatus, PresenceMember, RoomInfo } from '../lib/types';
import { Avatar } from './Avatar';

export const STATUS_LABELS: Record<ChatStatus, string> = {
  demo: '本地预览',
  connecting: '连接中',
  live: '已连接',
  offline: '连接中断',
  error: '连接异常',
};

export function RoomDetails({ room, messages, members, status, isCloud, presenceReady, ownClientId, onInvite, onConnect, onClose }: {
  room: RoomInfo;
  messages: ChatMessage[];
  members: PresenceMember[];
  status: ChatStatus;
  isCloud: boolean;
  presenceReady: boolean;
  ownClientId: string;
  onInvite: () => void;
  onConnect: () => void;
  onClose?: () => void;
}) {
  const nickname = members.find((member) => member.client_id === ownClientId)?.nickname || '你';
  const onlineReady = !isCloud || (presenceReady && status === 'live');
  return (
    <>
      <div className="room-details-heading">
        <span className="section-eyebrow">ROOM AT A GLANCE</span>
        <div><h2>这里的默契</h2>{onClose && <button className="icon-button room-details-close" aria-label="关闭房间信息" onClick={onClose}><X size={20} /></button>}</div>
        <span className="room-details-name"># {room.name}</span>
      </div>

      <section className="room-stats-card" aria-label="房间概况">
        <div className="stats-kicker"><Sparkles size={16} /><span>简单的表达，刚刚好</span></div>
        <div className="stats-big-number" data-testid="message-count">{String(messages.length).padStart(2, '0')}<span>次 67</span></div>
        <p>最近的每一句话，都是同一个暗号。</p>
        <div className="stats-divider" />
        <div className="stats-line"><span><Users size={15} />此刻在线</span><strong data-testid="online-count" className={!onlineReady ? 'online-count--pending' : ''}>{onlineReady ? members.length : '—'}{onlineReady && <small> 位</small>}</strong></div>
        <div className="stats-line"><span><Cloud size={15} />共享状态</span><span className={`connection-mini status--${status}`}><i />{STATUS_LABELS[status]}</span></div>
        {!isCloud && <p className="stats-footnote">本机在线 · 示例消息不计入人数</p>}
        {isCloud && <p className="stats-footnote">{onlineReady ? '共享在线 · 仅显示真实在线居民' : '尚未收到实时在线状态，不猜测人数'}</p>}
      </section>

      <section className="members-section" aria-label="在线居民">
        <div className="members-heading"><h3>房间里的朋友</h3><span>{onlineReady ? members.length : '—'}</span></div>
        {onlineReady && <div className="member-list">
          {members.slice(0, 5).map((member) => {
            const own = member.client_id === ownClientId;
            return (
              <div className="member-item" key={member.client_id}>
                <Avatar nickname={member.nickname} clientId={member.client_id} self={own} />
                <div><strong>{member.nickname}</strong><small>{own ? '就 是 你' : isCloud ? '一起 67 的居民' : '本机的另一个标签页'}</small></div>
                {own && <span className="you-tag">你</span>}
              </div>
            );
          })}
        </div>}
        <p className="presence-note">{!onlineReady ? '连接成功并收到在线同步后，才会显示真实居民。' : isCloud ? '朋友打开同一房间，就会出现在这里。' : '连接共享服务后，朋友们会出现在这里。'}</p>
      </section>

      <section className="house-rule">
        <span className="rule-kicker">OUR ONLY RULE</span>
        <span className="rule-quote" aria-hidden="true">“</span>
        <h3>不论说什么，<br />最后都是 <em>67</em>。</h3>
        <p>不是无言，是心照不宣。</p>
        <Sparkles className="rule-sparkle" size={32} strokeWidth={1.4} aria-hidden="true" />
      </section>

      <button className="share-card" onClick={onInvite}>
        <span className="share-card-icon"><Link2 size={19} /></span>
        <span><strong>把默契传给朋友</strong><small>一个链接，一起 67。</small></span>
        <ArrowUpRight size={17} />
      </button>
      <button className="connection-link" onClick={onConnect}>共享聊天室的连接指南<ArrowUpRight size={14} /></button>
      <span className="room-details-footnote">A LITTLE LESS NOISE. A LITTLE MORE 67. · {nickname}</span>
    </>
  );
}
