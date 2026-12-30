import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { convertDraft, getErrorMessage, makeMessage, mergeMessages } from '../lib/chat-core';
import { buildDemoMessages, createDemoTransport } from '../lib/demo';
import type { ChatMessage, ChatStatus, ChatTransport, PresenceMember } from '../lib/types';

function friendlySendError(error: unknown): string {
  const message = getErrorMessage(error);
  if (/rate|太快|too many|limit/i.test(message)) return '发送得有点快，请稍等一下再试。';
  if (/timeout|timed out/i.test(message)) return '发送超时，暂时没有确认送达。请重试。';
  if (/row.level.security|policy|permission/i.test(message)) return '共享数据库暂时无法接收消息，请检查连接配置。';
  if (/fetch|network|failed to fetch|网络/i.test(message)) return '网络连接异常，尚未确认送达。请先刷新消息，再重试。';
  return message || '尚未确认送达，请刷新消息后再试。';
}

export function useChatRoom(options: {
  roomSlug: string;
  nickname: string;
  clientId: string;
  tabId: string;
  anonymous: boolean;
  includeExamples: boolean;
  transport: ChatTransport | null;
  configurationError: string | null;
}) {
  const { roomSlug, nickname, clientId, tabId, anonymous, includeExamples, transport, configurationError } = options;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [members, setMembers] = useState<PresenceMember[]>([]);
  const [status, setStatus] = useState<ChatStatus>(configurationError ? 'error' : transport?.mode === 'cloud' ? 'connecting' : 'demo');
  const [detail, setDetail] = useState<string | null>(configurationError);
  const [error, setError] = useState<string | null>(configurationError);
  const [isLoading, setIsLoading] = useState(!configurationError);
  const [isSending, setIsSending] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const sendingLock = useRef(false);
  const lastSentAt = useRef(0);
  const currentRoom = useRef(roomSlug);
  currentRoom.current = roomSlug;
  const [presenceStatus, setPresenceStatus] = useState<ChatStatus>(configurationError ? 'error' : transport?.mode === 'cloud' ? 'connecting' : 'demo');
  const [presenceSynced, setPresenceSynced] = useState(false);
  const resolvedTransport = useMemo(() => transport ?? createDemoTransport(clientId), [transport, clientId]);
  const examples = useMemo(() => includeExamples && !configurationError && transport?.mode !== 'cloud' ? buildDemoMessages(roomSlug) : [], [roomSlug, includeExamples, configurationError, transport?.mode]);

  useEffect(() => {
    let active = true;
    setMessages(examples);
    setError(configurationError);
    setDetail(configurationError);
    setIsLoading(!configurationError);
    setStatus(configurationError ? 'error' : transport?.mode === 'cloud' ? 'connecting' : 'demo');

    if (configurationError) {
      setIsLoading(false);
      return;
    }

    let historyInFlight = false;
    let historyQueued = false;
    let everLive = false;
    let disconnected = false;
    const loadHistory = async () => {
      if (!active) return;
      if (historyInFlight) { historyQueued = true; return; }
      historyInFlight = true;
      try {
        const history = await resolvedTransport.loadMessages(roomSlug);
        if (!active) return;
        setMessages((current) => mergeMessages(current, [...examples, ...history.filter((message) => message.room_slug === roomSlug)], 100));
        setError((current) => current?.startsWith('消息加载失败：') ? null : current);
      } catch (loadError) {
        if (!active) return;
        setError(`消息加载失败：${getErrorMessage(loadError)}`);
        if (resolvedTransport.mode === 'cloud') { setStatus('error'); disconnected = true; }
      } finally {
        historyInFlight = false;
        if (active) setIsLoading(false);
        if (active && historyQueued) { historyQueued = false; void loadHistory(); }
      }
    };

    // Subscribe before loading history, so an insert during the fetch is not lost.
    const unsubscribe = resolvedTransport.subscribeMessages(roomSlug, (message) => {
      if (!active || message.room_slug !== roomSlug) return;
      setMessages((current) => mergeMessages(current, [message], 100));
    }, (nextStatus, nextDetail) => {
      if (!active) return;
      setStatus(nextStatus);
      setDetail(nextDetail ?? null);
      if (nextStatus === 'offline' || nextStatus === 'error' || (nextStatus === 'connecting' && everLive)) disconnected = true;
      if (nextStatus === 'live') {
        const catchUp = everLive || disconnected;
        everLive = true;
        disconnected = false;
        if (catchUp) void loadHistory();
      }
    });
    void loadHistory();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [roomSlug, resolvedTransport, configurationError, reloadKey, examples]);

  const ownNickname = anonymous ? '匿名旅人' : nickname;

  useEffect(() => {
    let active = true;
    const cloudPresence = transport?.mode === 'cloud' || !!configurationError;
    const ownMember: PresenceMember = {
      client_id: transport?.mode === 'cloud' || configurationError ? clientId : tabId,
      nickname: ownNickname,
      online_at: new Date().toISOString(),
    };
    setMembers(cloudPresence ? [] : [ownMember]);
    setPresenceSynced(!cloudPresence);
    setPresenceStatus(configurationError ? 'error' : cloudPresence ? 'connecting' : 'demo');
    if (configurationError) return;
    const unsubscribe = resolvedTransport.trackPresence(roomSlug, ownMember, (nextMembers) => {
      if (!active) return;
      setMembers(nextMembers);
      setPresenceSynced(true);
    }, (presenceStatus, presenceDetail) => {
      if (!active) return;
      setPresenceStatus(presenceStatus);
      if (presenceStatus === 'offline' || presenceStatus === 'error') {
        setPresenceSynced(false);
        setMembers([]);
      }
      // Presence has its own channel; do not mark healthy message delivery offline.
      if (presenceStatus === 'error' && presenceDetail) setDetail(presenceDetail);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [roomSlug, resolvedTransport, configurationError, clientId, tabId, ownNickname]);

  const send = useCallback(async (draft: string): Promise<boolean> => {
    const body = convertDraft(draft);
    if (!body) {
      setError('先写点什么吧，发出之后就会变成 67。');
      return false;
    }
    if (sendingLock.current) return false;
    if (configurationError) {
      setError(configurationError || '请先连接共享服务。');
      return false;
    }
    if (Date.now() - lastSentAt.current < 800) {
      setError('慢一点点，让每个 67 都被好好看见。');
      return false;
    }

    sendingLock.current = true;
    setIsSending(true);
    setError(null);
    const sentRoom = roomSlug;
    const message = makeMessage({ roomSlug, nickname, clientId, anonymous });
    try {
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const sent = await Promise.race([
        resolvedTransport.sendMessage({ ...message, body }),
        new Promise<never>((_, reject) => { timeoutId = setTimeout(() => reject(new Error('timeout')), 12_000); }),
      ]).finally(() => { if (timeoutId) clearTimeout(timeoutId); });
      lastSentAt.current = Date.now();
      if (currentRoom.current === sentRoom) setMessages((current) => mergeMessages(current, [sent], 100));
      return true;
    } catch (sendError) {
      if (currentRoom.current === sentRoom) setError(friendlySendError(sendError));
      return false;
    } finally {
      sendingLock.current = false;
      setIsSending(false);
    }
  }, [roomSlug, nickname, clientId, anonymous, resolvedTransport, configurationError]);

  const reload = useCallback(() => setReloadKey((current) => current + 1), []);
  const clearError = useCallback(() => setError(null), []);

  return {
    messages,
    members,
    status,
    detail,
    error,
    isLoading,
    isSending,
    isCloud: transport?.mode === 'cloud' || configurationError !== null,
    presenceStatus,
    presenceReady: configurationError === null && (transport?.mode !== 'cloud' || (presenceStatus === 'live' && presenceSynced)),
    send,
    reload,
    clearError,
  };
}
