import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import {
  ArrowDown, ArrowRight, ArrowUp, ArrowUpRight, Check, ChevronDown, CircleHelp,
  Cloud, Copy, Hash, Info, Leaf, Link2, LoaderCircle, Menu,
  PenLine, Plus, RotateCcw, ShieldCheck, Smile, Sparkles, Users, X,
} from 'lucide-react';
import { Avatar, RoomIcon } from './components/Avatar';
import { Modal } from './components/Modal';
import { RoomDetails, STATUS_LABELS } from './components/RoomDetails';
import { useChatRoom } from './hooks/useChatRoom';
import {
  DEFAULT_ROOMS, formatDay, formatMessageTime, getErrorMessage,
  getShareUrl, mergeRooms, normalizeNickname, normalizeRoomName,
} from './lib/chat-core';
import { createCloudTransport, getCloudConfig } from './lib/cloud';
import { createDemoTransport } from './lib/demo';
import {
  createCustomRoom, getCustomRooms, getInitialRoom, getOrCreateClientId,
  getSavedNickname, getTabId, saveCustomRooms, saveNickname,
} from './lib/storage';
import type { ChatMessage, ChatTransport, RoomInfo } from './lib/types';

type DialogName = 'invite' | 'connection' | 'nickname' | 'create' | 'help' | 'about' | 'room-info' | null;
type Toast = { text: string; tone: 'success' | 'info' };

function DecorativeSixtySeven() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="hero-orbit hero-orbit--one" />
      <div className="hero-orbit hero-orbit--two" />
      <span className="hero-67-outline">67</span>
      <span className="hero-67">67</span>
      <svg className="hero-star" viewBox="0 0 58 58" fill="none">
        <path d="M29 3C31 20 35 24 54 29C35 32 31 38 29 55C26 38 21 33 4 29C21 25 26 20 29 3Z" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
      </svg>
      <svg className="hero-smile" viewBox="0 0 74 74" fill="none">
        <path d="M64 32C66 50 54 65 35 65C16 65 4 52 5 34C6 14 21 6 38 8C52 9 61 18 64 32Z" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M25 29L25 32M47 27L48 30M23 43C31 54 45 51 50 40" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <div className="conversion-note"><span>你的话</span><ArrowRight size={13} /><strong>67</strong></div>
      <span className="hero-tiny-label">SAME WORDS. SAME VIBE.</span>
    </div>
  );
}

export default function App() {
  const [clientId] = useState(getOrCreateClientId);
  const [tabId] = useState(getTabId);
  const [nickname, setNickname] = useState(getSavedNickname);
  const [anonymous, setAnonymous] = useState(false);
  const [cloud] = useState<{ transport: ChatTransport | null; error: string | null }>(() => {
    try {
      const config = getCloudConfig();
      return { transport: config ? createCloudTransport(config) : null, error: null };
    } catch (error) { return { transport: null, error: getErrorMessage(error) }; }
  });
  const [initialLink] = useState(() => getInitialRoom(window.location.href));
  const [rooms, setRooms] = useState<RoomInfo[]>(() => mergeRooms([...DEFAULT_ROOMS, ...getCustomRooms()], initialLink.room?.isCustom ? [initialLink.room] : []));
  const [roomSlug, setRoomSlug] = useState(initialLink.slug);
  const [draft, setDraft] = useState('');
  const [messageFilter, setMessageFilter] = useState<'all' | 'mine'>('all');
  const [dialog, setDialog] = useState<DialogName>(null);
  const [nicknameDraft, setNicknameDraft] = useState(nickname);
  const [roomNameDraft, setRoomNameDraft] = useState('');
  const [roomDescriptionDraft, setRoomDescriptionDraft] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [compactViewport, setCompactViewport] = useState(() => window.innerHeight < 650);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [nearBottom, setNearBottom] = useState(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const roomTransport = useMemo(() => cloud.transport ?? createDemoTransport(clientId), [cloud.transport, clientId]);

  const activeRoom = rooms.find((room) => room.slug === roomSlug) ?? DEFAULT_ROOMS[0];
  const ownNickname = anonymous ? '匿名旅人' : nickname;
  const chat = useChatRoom({
    roomSlug,
    nickname,
    clientId,
    tabId,
    anonymous,
    includeExamples: !activeRoom.isCustom,
    transport: cloud.transport,
    configurationError: cloud.error,
  });
  const ownPresenceId = chat.isCloud ? clientId : tabId;
  const shareUrl = useMemo(() => getShareUrl(window.location.href, activeRoom), [activeRoom]);
  const visibleMessages = useMemo(() => messageFilter === 'mine' ? chat.messages.filter((message) => message.client_id === clientId && !message.is_demo) : chat.messages, [chat.messages, messageFilter, clientId]);
  const messageGroups = useMemo(() => {
    const groups: { day: string; messages: ChatMessage[] }[] = [];
    for (const message of visibleMessages) {
      const day = formatDay(message.created_at);
      const last = groups[groups.length - 1];
      if (last?.day === day) last.messages.push(message);
      else groups.push({ day, messages: [message] });
    }
    return groups;
  }, [visibleMessages]);
  const hasExamples = chat.messages.some((message) => message.is_demo);
  const latestVisibleId = visibleMessages[visibleMessages.length - 1]?.id;

  const notify = useCallback((text: string, tone: Toast['tone'] = 'success') => setToast({ text, tone }), []);
  const closeMobileMenu = useCallback(() => {
    setMobileMenu(false);
    if (isMobileViewport) window.requestAnimationFrame(() => mobileMenuButtonRef.current?.focus());
  }, [isMobileViewport]);
  const closeDialog = () => { setDialog(null); setDialogError(''); };
  const openConnection = () => { setMobileMenu(false); setDialog('connection'); setDialogError(''); };
  const openInvite = () => { setCopied(false); setCopyFailed(false); setMobileMenu(false); setDialog('invite'); };
  const openNickname = () => { setNicknameDraft(nickname); setDialogError(''); setDialog('nickname'); setMobileMenu(false); };
  const openCreateRoom = () => { setRoomNameDraft(''); setRoomDescriptionDraft(''); setDialogError(''); setDialog('create'); setMobileMenu(false); };
  const changeRoom = (room: RoomInfo) => {
    setRoomSlug(room.slug);
    setDraft('');
    setMessageFilter('all');
    setNearBottom(true);
    closeMobileMenu();
    setEmojiOpen(false);
    chat.clearError();
  };

  useEffect(() => {
    document.title = `${activeRoom.name} · 67 chat — 反正都是 67`;
    try { window.history.replaceState(null, '', getShareUrl(window.location.href, activeRoom)); } catch { /* Preview embeds may restrict history. */ }
  }, [activeRoom]);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const onChange = (event: MediaQueryListEvent) => {
      setIsMobileViewport(event.matches);
      if (!event.matches) setMobileMenu(false);
    };
    setIsMobileViewport(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    const updateHeight = () => {
      const height = viewport?.height ?? window.innerHeight;
      setCompactViewport(height < 650);
      document.documentElement.style.setProperty('--app-height', `${Math.round(height)}px`);
    };
    updateHeight();
    viewport?.addEventListener('resize', updateHeight);
    window.addEventListener('resize', updateHeight);
    return () => {
      viewport?.removeEventListener('resize', updateHeight);
      window.removeEventListener('resize', updateHeight);
    };
  }, []);

  useEffect(() => {
    if (!mobileMenu || !isMobileViewport || dialog) return;
    sidebarRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeMobileMenu(); return; }
      if (event.key !== 'Tab') return;
      const buttons = Array.from(sidebarRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []).filter((button) => button.getClientRects().length > 0);
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [mobileMenu, isMobileViewport, dialog, closeMobileMenu]);

  useEffect(() => {
    let active = true;
    const acceptRooms = (incoming: RoomInfo[]) => {
      const safeRooms = incoming.filter((room) => !DEFAULT_ROOMS.some((defaultRoom) => defaultRoom.slug === room.slug));
      if (active) setRooms((current) => mergeRooms(current, safeRooms));
    };
    const unsubscribe = roomTransport.subscribeRooms((room) => acceptRooms([room]));
    void roomTransport.loadRooms().then(acceptRooms).catch(() => { /* Built-in rooms are still available if the service is down. */ });
    if (cloud.transport && initialLink.room?.isCustom && initialLink.room.name !== '共享房间') {
      void cloud.transport.createRoom({ ...initialLink.room, created_by: clientId }).then((room) => acceptRooms([room])).catch(() => { /* A shared URL can still load messages when room creation is rate-limited. */ });
    }
    return () => { active = false; unsubscribe(); };
  }, [roomTransport, cloud.transport, initialLink, clientId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, 52), 104)}px`;
  }, [draft]);

  useEffect(() => {
    const feed = feedRef.current;
    if (feed && nearBottom) feed.scrollTop = feed.scrollHeight;
  }, [latestVisibleId, roomSlug, messageFilter, nearBottom]);

  useEffect(() => {
    if (!emojiOpen) return;
    const closeOutside = (event: PointerEvent) => { if (!emojiRef.current?.contains(event.target as Node)) setEmojiOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [emojiOpen]);

  const sendDraft = async () => {
    const sent = await chat.send(draft);
    if (sent) {
      setDraft('');
      setMessageFilter('all');
      setNearBottom(true);
      notify(!chat.isCloud ? '已在本机发送 67。' : !cloud.transport ? '共享配置异常，新房间仅保存到本机，目前不能发送。' : chat.status === 'live' ? '已发送 67，共享房间已收到。' : '已保存到共享房间。实时连接未就绪，消息可能延迟显示。');
      textareaRef.current?.focus();
    }
  };

  const onSendKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendDraft();
    }
  };

  const copyInvite = async () => {
    let success = false;
    try {
      await navigator.clipboard.writeText(shareUrl);
      success = true;
    } catch {
      const field = document.createElement('textarea');
      field.value = shareUrl;
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      try { success = document.execCommand('copy'); } catch { success = false; }
      field.remove();
    }
    setCopied(success);
    setCopyFailed(!success);
    notify(success ? '链接已复制，把这份 67 传给朋友。' : '暂时无法自动复制，请选中链接手动复制。', success ? 'success' : 'info');
  };

  const submitNickname = (event: FormEvent) => {
    event.preventDefault();
    if (!nicknameDraft.trim()) { setDialogError('给自己起个昵称吧。'); return; }
    const next = normalizeNickname(nicknameDraft);
    setNickname(next);
    setAnonymous(false);
    saveNickname(next);
    closeDialog();
    notify(`你好，${next}。很高兴一起 67。`);
  };

  const submitRoom = async (event: FormEvent) => {
    event.preventDefault();
    const name = normalizeRoomName(roomNameDraft);
    if (!name) { setDialogError('房间需要一个名字。'); return; }
    setCreatingRoom(true);
    setDialogError('');
    try {
      const requested = createCustomRoom(name, roomDescriptionDraft, clientId);
      const created = await roomTransport.createRoom(requested);
      setRooms((current) => {
        const next = mergeRooms(current, [created]);
        saveCustomRooms(next);
        return next;
      });
      setRoomSlug(created.slug);
      setDraft('');
      setMessageFilter('all');
      setNearBottom(true);
      closeDialog();
      notify(cloud.transport ? `「${created.name}」已创建，邀请朋友来一起 67。` : cloud.error ? '共享配置异常，新房间仅保存到本机，目前不能发送。' : `「${created.name}」已在本机创建。`);
    } catch (error) { setDialogError(getErrorMessage(error)); }
    finally { setCreatingRoom(false); }
  };

  const scrollToLatest = () => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' });
    setNearBottom(true);
  };

  const selectMessageFilter = (next: 'all' | 'mine') => {
    setMessageFilter(next);
    setNearBottom(true);
  };

  const roomDetails = (inModal = false) => (
    <RoomDetails
      room={activeRoom}
      messages={chat.messages}
      members={chat.members}
      status={chat.status}
      isCloud={chat.isCloud}
      presenceReady={chat.presenceReady}
      ownClientId={ownPresenceId}
      onInvite={openInvite}
      onConnect={openConnection}
      onClose={inModal ? closeDialog : undefined}
    />
  );

  return (
    <div className={`app-shell ${compactViewport ? 'app-shell--compact' : ''}`}>
      {mobileMenu && <button className="mobile-menu-backdrop" aria-label="收起导航" tabIndex={-1} onClick={closeMobileMenu} />}
      <aside ref={sidebarRef} className={`sidebar ${mobileMenu ? 'sidebar--open' : ''}`} aria-label="主导航" inert={isMobileViewport && !mobileMenu ? true : undefined} aria-hidden={isMobileViewport && !mobileMenu ? true : undefined}>
        <button className="brand" onClick={() => changeRoom(DEFAULT_ROOMS[0])} aria-label="67 chat，返回大厅">
          <span className="brand-symbol">67</span>
          <span className="brand-name">67 <span>chat</span><small>一间聊天室，一种默契。</small></span>
        </button>

        <div className="sidebar-navigation">
          <div className="nav-section-label"><span>聊天房间</span><button className="small-icon-button" onClick={openCreateRoom} aria-label="创建新房间" title="创建新房间"><Plus size={16} /></button></div>
          <nav className="room-nav" aria-label="聊天房间">
            {rooms.map((room) => (
              <button key={room.slug} className={`nav-room ${room.slug === roomSlug ? 'nav-room--active' : ''}`} onClick={() => changeRoom(room)} aria-current={room.slug === roomSlug ? 'page' : undefined}>
                <span className="nav-room-icon"><RoomIcon slug={room.slug} /></span><span>{room.name}</span>
                {room.slug === roomSlug && <span className="nav-active-dot" />}
              </button>
            ))}
          </nav>

          <div className="nav-section-label nav-section-label--other">了解更多</div>
          <nav className="secondary-nav" aria-label="帮助与说明">
            <button onClick={() => { setDialog('help'); setMobileMenu(false); }}><CircleHelp size={17} strokeWidth={1.7} /><span>使用指南</span><ArrowUpRight size={13} /></button>
            <button onClick={() => { setDialog('about'); setMobileMenu(false); }}><Info size={17} strokeWidth={1.7} /><span>关于 67</span></button>
          </nav>
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <span className="sidebar-note-kicker">THE ART OF 67</span>
            <Sparkles className="sidebar-note-sparkle" size={33} strokeWidth={1.4} aria-hidden="true" />
            <h2>不必多言。<br />67 就懂了。</h2>
            <p>少一点解释，多一点默契。</p>
            <span className="sidebar-note-flower" aria-hidden="true">✳</span>
          </div>
          <button className="profile-button" onClick={openNickname} aria-label={`修改昵称，当前为 ${nickname}`}>
            <Avatar nickname={nickname} self />
            <span className="profile-text"><strong>{nickname}</strong><small>{anonymous ? '匿名参与 · 无需注册' : chat.isCloud ? '共享游客 · 无需注册' : '本机游客 · 无需注册'}</small></span>
            <ChevronDown size={15} />
          </button>
        </div>
      </aside>

      <main className="workspace" inert={isMobileViewport && mobileMenu ? true : undefined}>
        <header className="topbar">
          <div className="topbar-left">
            <button ref={mobileMenuButtonRef} className="icon-button mobile-menu-trigger" aria-label="打开房间导航" aria-expanded={mobileMenu} onClick={() => setMobileMenu(true)}><Menu size={22} /></button>
            <span className="breadcrumb-hash"><Hash size={18} /></span>
            <strong className="breadcrumb-room">{activeRoom.name}</strong>
            <span className="breadcrumb-divider" />
            <span className="breadcrumb-description">公共聊天室</span>
          </div>
          <div className="topbar-actions">
            <button className={`connection-badge connection-badge--${chat.status}`} onClick={openConnection} title={chat.detail || '查看共享连接说明'} aria-label={`共享状态：${STATUS_LABELS[chat.status]}，查看连接说明`}>
              <span className="status-dot" /><span>{chat.status === 'live' ? '云端已连接' : STATUS_LABELS[chat.status]}</span><ChevronDown size={12} />
            </button>
            <button className="invite-button" onClick={openInvite} aria-label="邀请朋友"><Link2 size={15} /><span>邀请朋友</span></button>
            <button className="icon-button room-info-trigger" onClick={() => setDialog('room-info')} aria-label="查看房间在线状态"><Users size={19} /></button>
          </div>
        </header>

        <div className="workspace-content">
          <section className="chat-column" aria-label={`${activeRoom.name}聊天室`}>
            <section className="hero" aria-labelledby="hero-title">
              <div className="hero-content">
                <div className="hero-eyebrow"><span />LESS WORDS. MORE 67.</div>
                <h1 id="hero-title">说点什么。<br />反正都是 <em>67</em><span>。</span></h1>
                <p>不用组织语言，不用担心说错。<br />每一句话，都会变成同一份默契。</p>
              </div>
              <DecorativeSixtySeven />
            </section>

            <div className="chat-panel">
              <div className="feed-topline">
                <div className="feed-title"><h2>房间消息</h2><span className="public-tag">公开</span>{chat.status === 'live' && <span className="live-tag"><i />实时</span>}</div>
                <div className="message-tabs" role="tablist" aria-label="筛选消息">
                  <button id="filter-all" role="tab" aria-controls="room-message-panel" aria-selected={messageFilter === 'all'} tabIndex={messageFilter === 'all' ? 0 : -1} className={messageFilter === 'all' ? 'message-tab--active' : ''} onClick={() => selectMessageFilter('all')} onKeyDown={(event) => {
                    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                      event.preventDefault();
                      const next = event.key === 'Home' ? 'all' : 'mine';
                      selectMessageFilter(next);
                      document.getElementById(`filter-${next}`)?.focus();
                    }
                  }}>全部消息</button>
                  <button id="filter-mine" role="tab" aria-controls="room-message-panel" aria-selected={messageFilter === 'mine'} tabIndex={messageFilter === 'mine' ? 0 : -1} className={messageFilter === 'mine' ? 'message-tab--active' : ''} onClick={() => selectMessageFilter('mine')} onKeyDown={(event) => {
                    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                      event.preventDefault();
                      const next = event.key === 'End' ? 'mine' : 'all';
                      selectMessageFilter(next);
                      document.getElementById(`filter-${next}`)?.focus();
                    }
                  }}>我的消息</button>
                </div>
              </div>
              {activeRoom.isCustom && activeRoom.description && <p className="room-description">{activeRoom.description}</p>}

              <div className="message-feed-wrap" id="room-message-panel" role="tabpanel" aria-labelledby={`filter-${messageFilter}`}>
                <div
                  className="message-feed"
                  ref={feedRef}
                  role="log"
                  aria-label="聊天消息"
                  aria-live="polite"
                  aria-relevant="additions"
                  tabIndex={0}
                  data-testid="message-feed"
                  onScroll={(event) => {
                    const element = event.currentTarget;
                    setNearBottom(element.scrollHeight - element.scrollTop - element.clientHeight < 100);
                  }}
                >
                  {chat.isLoading && visibleMessages.length === 0 ? (
                    <div className="empty-feed"><LoaderCircle className="spin" size={27} /><p>正在找房间里的 67…</p></div>
                  ) : visibleMessages.length === 0 ? (
                    <div className="empty-feed"><span className="empty-67">67<span>✦</span></span><h3>{messageFilter === 'mine' ? '你的第一句 67，还在路上。' : '第一声 67，等你来说。'}</h3><p>{messageFilter === 'mine' ? '随便说点什么，发出去就会出现在这里。' : '随便说点什么，默契从这一句开始。'}</p></div>
                  ) : messageGroups.map((group) => (
                    <div className="message-group" key={group.day}>
                      <div className="message-day"><span>{group.day}</span></div>
                      {group.messages.map((message) => {
                        const own = !message.is_demo && message.client_id === clientId;
                        return (
                          <article className={`message-row ${own ? 'message-row--own' : ''}`} key={message.id} data-testid="chat-message" data-room={message.room_slug} data-own={own}>
                            {!own && <Avatar nickname={message.nickname} clientId={message.client_id} />}
                            <div className="message-content">
                              <div className="message-meta"><span>{own ? '你' : message.nickname}</span>{message.is_demo && <span className="demo-tag">示例</span>}<time dateTime={message.created_at}>{formatMessageTime(message.created_at)}</time></div>
                              <div className="message-bubble" aria-label={`${own ? '你' : message.nickname}：${message.body}${message.is_demo ? '，示例消息' : ''}`}><span>{message.body}</span>{own && <Check size={13} strokeWidth={2} />}</div>
                            </div>
                            {own && <Avatar nickname={message.nickname} self />}
                          </article>
                        );
                      })}
                    </div>
                  ))}
                  {!chat.isLoading && !chat.isCloud && hasExamples && <div className="example-notice"><Sparkles size={12} /><span>示例消息，只作界面预览。你的发送仅保存在此浏览器。</span></div>}
                  {!chat.isLoading && !chat.isCloud && !hasExamples && <div className="example-notice"><Info size={12} /><span>本地预览 · 跨设备共享需要连接云端服务。</span></div>}
                </div>
                {!nearBottom && <button className="scroll-latest" onClick={scrollToLatest} aria-label="回到最新消息"><ArrowDown size={17} /></button>}
              </div>

              {chat.status === 'offline' && <div className="connection-alert" role="status"><Cloud size={15} /><span>连接中断，正在重新连接共享房间。</span><button onClick={chat.reload} aria-label="重新连接"><RotateCcw size={14} /></button></div>}
              {chat.error && <div className="message-error" role="alert"><Info size={15} /><span>{chat.error}</span><button onClick={chat.clearError} aria-label="关闭提示"><X size={15} /></button></div>}

              <form className={`composer ${chat.isSending ? 'composer--sending' : ''}`} onSubmit={(event) => { event.preventDefault(); void sendDraft(); }}>
                <label className="composer-label" htmlFor="message-input"><span className="composer-label-dot" />{cloud.error ? '共享配置异常，暂不能发送。' : '轮到你了，随便说点什么。'}</label>
                <textarea
                  ref={textareaRef}
                  id="message-input"
                  value={draft}
                  onChange={(event) => { setDraft(event.target.value); if (chat.error) chat.clearError(); }}
                  onKeyDown={onSendKeyDown}
                  onFocus={(event) => { if (compactViewport) event.currentTarget.closest('.composer')?.scrollIntoView({ block: 'nearest', behavior: 'auto' }); }}
                  placeholder="随便说点什么，发出去都会变成 67…"
                  maxLength={1200}
                  rows={2}
                  aria-describedby="privacy-note"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={chat.isSending}
                />
                <div className="composer-actions">
                  <div className="composer-tools">
                    <div className="emoji-wrapper" ref={emojiRef}>
                      <button type="button" className={`icon-button emoji-button ${emojiOpen ? 'emoji-button--active' : ''}`} aria-label="选择表情" aria-expanded={emojiOpen} onClick={() => setEmojiOpen((current) => !current)}><Smile size={19} strokeWidth={1.6} /></button>
                      {emojiOpen && <div className="emoji-picker" aria-label="选择表情">{['🙂', '👀', '🌿', '✨', '🌙', '👋', '💬', '🫶', '☁️', '67', '66', '💜'].map((emoji) => <button type="button" key={emoji} aria-label={`添加 ${emoji}`} onClick={() => { setDraft((current) => `${current}${emoji}`); setEmojiOpen(false); textareaRef.current?.focus(); }}>{emoji}</button>)}</div>}
                    </div>
                    <span className="composer-tool-divider" />
                    <button type="button" className="anonymous-toggle" role="switch" aria-checked={anonymous} title="匿名发送仅隐藏昵称，公开消息仍包含可关联的匿名设备身份。" onClick={() => setAnonymous((current) => !current)}><span className={`toggle-track ${anonymous ? 'toggle-track--on' : ''}`}><span /></span><span>匿名发送</span></button>
                  </div>
                  <button type="submit" className="send-button" disabled={chat.isSending || !!cloud.error} aria-label="发送 67" data-testid="send-button">{chat.isSending ? <LoaderCircle size={16} className="spin" /> : <ArrowUp size={17} strokeWidth={2.1} />}<span>{chat.isSending ? '正在发送' : '发送 67'}</span></button>
                </div>
              </form>
              <div className="composer-footnote"><span id="privacy-note"><ShieldCheck size={12} />本应用不上传原文，只发送 67。</span><span className="keyboard-hint">Enter 发送 · Shift + Enter 换行</span></div>
            </div>
          </section>

          <aside className="room-sidebar" aria-label="房间信息">{roomDetails()}</aside>
        </div>
        <footer className="workspace-footer"><span><Leaf size={12} />少一点噪声，多一点 67。</span><span>MADE FOR A LITTLE LESS NOISE.</span></footer>
      </main>

      {dialog === 'invite' && (
        <Modal title="把这份 67，传给朋友。" eyebrow="GOOD THINGS ARE MEANT TO BE SHARED" icon={<Link2 size={23} />} onClose={closeDialog}>
          <p className="modal-description">邀请朋友加入「{activeRoom.name}」。打开同一个链接，就是同一个房间。</p>
          <label className="field-label" htmlFor="share-link">房间链接</label>
          <div className="share-link-field"><input id="share-link" value={shareUrl} readOnly onFocus={(event) => event.currentTarget.select()} /><button onClick={() => void copyInvite()} aria-label="复制房间链接">{copied ? <Check size={17} /> : <Copy size={17} />}</button></div>
          {(chat.status !== 'live' || ['localhost', '127.0.0.1'].includes(window.location.hostname)) && (
            <div className="notice-box notice-box--warm"><Info size={17} /><p>{['localhost', '127.0.0.1'].includes(window.location.hostname) ? '当前是本机地址，朋友还不能通过这个链接访问。上线后，请使用公开网址分享。' : !chat.isCloud ? '目前是本地预览，朋友无法看到你本机的消息。连接云端并重新发布后，即可真正共享。' : '共享服务尚未就绪或连接已中断。朋友可打开网页，但实时聊天要等连接恢复。'}</p></div>
          )}
          <button className="primary-button full-width" onClick={() => void copyInvite()}>{copied ? <Check size={17} /> : <Copy size={17} />}{copied ? '已复制，去分享吧' : '复制邀请链接'}</button>
          <p className={`invite-feedback ${copyFailed ? 'invite-feedback--error' : ''} ${!copied && !copyFailed ? 'invite-feedback--empty' : ''}`} role="status" aria-live="polite">{copied ? '链接已复制，把这份 67 传给朋友。' : copyFailed ? '暂时无法自动复制。请选中上方链接，手动复制。' : ''}</p>
          <p className="modal-bottom-note">共享连接正常时，朋友打开链接即可加入。无需注册。</p>
        </Modal>
      )}

      {dialog === 'connection' && (
        <Modal title="让所有人，看见同一句 67。" eyebrow="ONE ROOM. ONE SHARED VIBE." icon={<Cloud size={24} />} onClose={closeDialog} className="connection-modal">
          <p className="modal-description">GitHub 负责托管网页，Supabase 负责共享消息与在线状态。两者配合，才是真正能互相聊天的在线聊天室。</p>
          <div className={`connection-state-box connection-state-box--${chat.status}`}><span className="status-dot" /><div><strong>当前：{STATUS_LABELS[chat.status]}</strong><p>{!chat.isCloud ? '尚未配置共享数据库，现在仅能在本机预览。' : chat.status === 'live' ? '共享服务已连接，消息实时同步。' : chat.status === 'connecting' ? '已配置共享数据库，正在等待实时连接。' : '共享配置存在，但实时连接或消息读取尚未成功。'}</p></div></div>
          {cloud.error && <div className="notice-box notice-box--error"><Info size={16} /><p>{cloud.error}</p></div>}
          <ol className="connection-steps">
            <li><span>01</span><div><h3>准备共享数据库</h3><p>在 Supabase 创建项目，在 SQL Editor 运行项目中的 <code>supabase/schema.sql</code>。它允许匿名加入，且只允许保存 67。</p></div></li>
            <li><span>02</span><div><h3>连接项目</h3><p>在 GitHub 仓库的 Settings → Secrets and variables → Actions → Variables 添加：</p><code className="variable-code">VITE_SUPABASE_URL<br />VITE_SUPABASE_ANON_KEY</code><p className="field-help">填写项目 URL 和公开 anon / publishable key，绝不填写 service_role 密钥。</p></div></li>
            <li><span>03</span><div><h3>发布，并邀请朋友</h3><p>将代码推送到 main。GitHub Actions 会构建并发布到 Pages。在仓库 Settings → Pages 中，将 Source 设为 GitHub Actions。</p></div></li>
          </ol>
          <details className="deploy-details"><summary>怎么确认已经真正上线？</summary><p>Actions 的 deploy-pages 成功后，打开 Pages 给出的公开网址，用两个不同设备进入同一房间发送 67。两边都收到，且顶部显示「云端已连接」，才算共享成功。</p><p>刚修改 Variables 时，请重新运行发布工作流，再刷新页面。配置只影响新的构建，不会给当前网页自动填入密钥。</p></details>
          <div className="modal-actions"><a className="secondary-button" href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">打开 Supabase<ArrowUpRight size={15} /></a><button className="primary-button" onClick={() => window.location.reload()}><RotateCcw size={16} />重新加载页面</button></div>
          <p className="modal-bottom-note">中文完整步骤在项目 docs/DEPLOY.md 中。聊天消息不会写入 GitHub。</p>
        </Modal>
      )}

      {dialog === 'nickname' && (
        <Modal title="在这里，你叫什么？" eyebrow="NICE TO MEET YOU, 67." icon={<PenLine size={23} />} onClose={closeDialog}>
          <p className="modal-description">昵称只用于显示。不需要账号，也不用留下真实姓名。</p>
          <form onSubmit={submitNickname}>
            <label className="field-label" htmlFor="nickname-input">你的昵称</label>
            <input className="text-input" id="nickname-input" value={nicknameDraft} onChange={(event) => setNicknameDraft(event.target.value)} placeholder="比如：路过的风" maxLength={18} autoFocus />
            <p className="field-help">最多 18 个字符。聊天内容仍然只有 67。</p>
            {dialogError && <p className="form-error" role="alert">{dialogError}</p>}
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={closeDialog}>取消</button><button type="submit" className="primary-button">就叫我这个<ArrowRight size={16} /></button></div>
          </form>
        </Modal>
      )}

      {dialog === 'create' && (
        <Modal title="给默契，一个新房间。" eyebrow="A NEW SPACE FOR THE SAME VIBE." icon={<Plus size={24} />} onClose={closeDialog}>
          <p className="modal-description">起个名字，邀请想一起 67 的朋友。每个房间都有自己的消息与在线状态。</p>
          <form onSubmit={(event) => void submitRoom(event)}>
            <label className="field-label" htmlFor="room-name-input">房间名字</label>
            <input className="text-input" id="room-name-input" value={roomNameDraft} onChange={(event) => setRoomNameDraft(event.target.value)} placeholder="比如：摸鱼俱乐部" maxLength={24} autoFocus />
            <label className="field-label field-label--spaced" htmlFor="room-description-input">一句介绍 <span>（可选）</span></label>
            <input className="text-input" id="room-description-input" value={roomDescriptionDraft} onChange={(event) => setRoomDescriptionDraft(event.target.value)} placeholder="在这里，想说什么都可以。" maxLength={80} />
            {!cloud.transport && <div className="notice-box notice-box--warm"><Info size={16} /><p>{cloud.error ? '共享配置异常，新房间仅保存到本机。恢复配置并重新发布后，才能创建共享房间。' : '本地创建的房间保存在当前浏览器。完成共享连接并上线后，新建的房间才能被朋友访问。'}</p></div>}
            {dialogError && <p className="form-error" role="alert">{dialogError}</p>}
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={closeDialog}>取消</button><button type="submit" className="primary-button" disabled={creatingRoom}>{creatingRoom ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}创建房间</button></div>
          </form>
        </Modal>
      )}

      {dialog === 'help' && (
        <Modal title="没什么需要学的。" eyebrow="YOUR VERY SHORT GUIDE TO 67" icon={<CircleHelp size={24} />} onClose={closeDialog}>
          <p className="modal-description">规则只有一条：不管说什么，最后都是 67。</p>
          <ol className="guide-steps">
            <li><span>01</span><div><h3>选一个房间</h3><p>大厅、深夜电台、脑洞广场，或者给自己创建一个新房间。</p></div></li>
            <li><span>02</span><div><h3>随便输入</h3><p>开心、难过、打招呼，甚至一串表情，都可以。</p></div></li>
            <li><span>03</span><div><h3>点击「发送 67」</h3><p>本应用不会上传或主动保存聊天原文。发送内容只有 67，别人看到的也只有 67。</p></div></li>
            <li><span>04</span><div><h3>把链接发给朋友</h3><p>公开上线并连接共享服务后，同一房间的朋友就能实时收到你的 67。</p></div></li>
          </ol>
          <div className="guide-keyboard"><span>Enter</span> 发送 <span>Shift + Enter</span> 换行</div>
          <button className="primary-button full-width" onClick={closeDialog}>懂了，去说一句 67<ArrowRight size={16} /></button>
        </Modal>
      )}

      {dialog === 'about' && (
        <Modal title="一个有点奇怪，也刚刚好的聊天室。" eyebrow="A LITTLE LESS NOISE. A LITTLE MORE 67." icon={<Sparkles size={25} />} onClose={closeDialog}>
          <div className="about-sixty-seven" aria-hidden="true">67<span>✳</span></div>
          <p className="about-copy">有时候，我们想说的很多。<br />有时候，一句 67 就够了。</p>
          <p className="modal-description">这里不评判表达，也不需要组织语言。每一句话都会被折叠成同一个暗号。让交流轻一点，让默契多一点。</p>
          <div className="privacy-card"><ShieldCheck size={20} /><div><strong>发送前，只保留 67</strong><p>本应用在发送前直接替换为 67，不上传、也不主动保存聊天原文。公开聊天室数据库仅保存 67、昵称、房间、时间和匿名设备身份。浏览器、输入法与剪贴板不受本应用控制。</p></div></div>
          <p className="field-help">匿名发送仅隐藏昵称，匿名设备身份仍可关联消息。匿名开放房间仍有滥用风险，基础数据库限流不能代替完整防滥用措施。请友善聊天，不要输入个人信息。</p>
          <button className="primary-button full-width" onClick={closeDialog}>一起 67<ArrowRight size={16} /></button>
        </Modal>
      )}

      {dialog === 'room-info' && <Modal title="房间里的此刻" icon={<Users size={23} />} onClose={closeDialog} className="room-info-modal">{roomDetails(true)}</Modal>}

      {toast && <div className={`toast toast--${toast.tone}`} role="status" aria-live="polite">{toast.tone === 'success' ? <Check size={17} /> : <Info size={17} />}<span>{toast.text}</span><button onClick={() => setToast(null)} aria-label="关闭通知"><X size={14} /></button></div>}
      <span className="sr-only" aria-live="polite">当前身份：{ownNickname}。</span>
    </div>
  );
}
