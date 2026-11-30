import { queryOptions } from "@tanstack/react-query";
import type {
  IngestSession,
  IngestSessionDetailResponse,
  IngestSessionMemory,
  IngestSessionStatus,
  ListIngestSessionsResponse,
} from "@memcontext/types";
import { api, ApiError } from "../api";

export type {
  IngestSession,
  IngestSessionDetailResponse,
  IngestSessionMemory,
  IngestSessionStatus,
  ListIngestSessionsResponse,
};

const PROCESSING_REFETCH_MS = 5_000;

export interface ListSessionsParams {
  workspaceId?: string;
  scope?: string;
  client?: string;
  project?: string;
  limit?: number;
  offset?: number;
}

export const sessionsQueryOptions = (params: ListSessionsParams) =>
  queryOptions({
    queryKey: ["ingest-sessions", params] as const,
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      if (params.workspaceId) searchParams.set("workspaceId", params.workspaceId);
      if (params.scope) searchParams.set("scope", params.scope);
      if (params.client) searchParams.set("client", params.client);
      if (params.project) searchParams.set("project", params.project);
      if (params.limit) searchParams.set("limit", String(params.limit));
      if (params.offset) searchParams.set("offset", String(params.offset));
      const query = searchParams.toString();
      return api.get<ListIngestSessionsResponse>(
        `/api/memories/sessions${query ? `?${query}` : ""}`,
      );
    },
    enabled: !!params.workspaceId,
    refetchInterval: (query) =>
      query.state.data?.sessions.some((s) => s.status === "processing")
        ? PROCESSING_REFETCH_MS
        : false,
  });

export const sessionDetailQueryOptions = (params: {
  id: string;
  workspaceId?: string;
  scope?: string;
}) =>
  queryOptions({
    queryKey: [
      "ingest-session",
      params.id,
      params.workspaceId ?? null,
      params.scope ?? null,
    ] as const,
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      if (params.workspaceId) searchParams.set("workspaceId", params.workspaceId);
      if (params.scope) searchParams.set("scope", params.scope);
      const query = searchParams.toString();
      return api.get<IngestSessionDetailResponse>(
        `/api/memories/sessions/${encodeURIComponent(params.id)}${query ? `?${query}` : ""}`,
      );
    },
    enabled: !!params.id && !!params.workspaceId,
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status === 404) && failureCount < 2,
    refetchInterval: (query) =>
      query.state.data?.session.status === "processing"
        ? PROCESSING_REFETCH_MS
        : false,
  });
