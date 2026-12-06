"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomDTO, RoomDirection, StorageMode } from "@/lib/rooms/types";

const POLLING_INTERVAL_MS = 3000;

interface RoomsListResponse {
  ok: boolean;
  mode?: StorageMode;
  rooms?: RoomDTO[];
  serverTime?: string;
  message?: string;
}

interface RoomDetailResponse {
  ok: boolean;
  mode?: StorageMode;
  room?: RoomDTO;
  message?: string;
}

export function useRoomsPolling(directionFilter?: RoomDirection | "all") {
  const [rooms, setRooms] = useState<RoomDTO[]>([]);
  const [storageMode, setStorageMode] = useState<StorageMode | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const fetchRooms = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (!silent) {
        setRefreshing(true);
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const params = new URLSearchParams();
        if (directionFilter && directionFilter !== "all") {
          params.set("direction", directionFilter);
        }

        const query = params.toString();
        const response = await fetch(query ? `/api/rooms?${query}` : "/api/rooms", {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!response.ok) {
          const failBody = (await response.json().catch(() => null)) as
            | { message?: string }
            | null;
          throw new Error(
            failBody?.message ??
              `팟 목록 요청에 실패했습니다. (HTTP ${response.status})`
          );
        }

        const data = (await response.json()) as RoomsListResponse;
        if (!mountedRef.current) return;

        // 취소/완료된 방을 제외하고 활성 방(RECRUITING, MATCHED)만 우선 노출
        const activeRooms = (data.rooms ?? []).filter(
          (room) => room.status === "RECRUITING" || room.status === "MATCHED"
        );
        setRooms(activeRooms);
        setStorageMode(data.mode ?? null);
        setError(null);
        setLastSyncedAt(new Date());
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (!mountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "실시간 팟 목록을 불러오지 못했습니다."
        );
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [directionFilter]
  );

  useEffect(() => {
    mountedRef.current = true;
    void fetchRooms({ silent: false });

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchRooms({ silent: true });
      }
    }, POLLING_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchRooms({ silent: true });
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      mountedRef.current = false;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
      abortRef.current?.abort();
    };
  }, [fetchRooms]);

  return {
    rooms,
    storageMode,
    loading,
    refreshing,
    error,
    lastSyncedAt,
    refresh: () => fetchRooms({ silent: false }),
  };
}

export function useRoomDetailPolling(roomId: string) {
  const [room, setRoom] = useState<RoomDTO | null>(null);
  const [storageMode, setStorageMode] = useState<StorageMode | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const fetchDetail = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setError(null);
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}`,
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );

        if (response.status === 404) {
          if (!mountedRef.current) return;
          setNotFound(true);
          setRoom(null);
          setError("존재하지 않거나 종료된 택시팟입니다.");
          return;
        }

        if (!response.ok) {
          const failBody = (await response.json().catch(() => null)) as
            | { message?: string }
            | null;
          throw new Error(
            failBody?.message ??
              `방 정보를 불러오지 못했습니다. (HTTP ${response.status})`
          );
        }

        const data = (await response.json()) as RoomDetailResponse;
        if (!mountedRef.current) return;

        setNotFound(false);
        setRoom(data.room ?? null);
        setStorageMode(data.mode ?? null);
        setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (!mountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "대기실 정보를 불러오는 중 오류가 발생했습니다."
        );
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [roomId]
  );

  useEffect(() => {
    mountedRef.current = true;
    void fetchDetail({ silent: false });

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchDetail({ silent: true });
      }
    }, POLLING_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchDetail({ silent: true });
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      mountedRef.current = false;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
      abortRef.current?.abort();
    };
  }, [fetchDetail]);

  return {
    room,
    setRoom,
    storageMode,
    loading,
    error,
    notFound,
    refresh: () => fetchDetail({ silent: false }),
  };
}
