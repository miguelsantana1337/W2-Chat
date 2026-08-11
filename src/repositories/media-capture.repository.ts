import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import type { MediaCaptureJobRecord } from "../types/domain.js";

export class MediaCaptureRepository {
  static readonly BUCKET = "lead-media";

  constructor(private readonly db: SupabaseClient) {}

  async claim(batchSize: number) {
    const { data, error } = await this.db.rpc("claim_media_capture_jobs", {
      p_limit: batchSize,
    });
    if (error) {
      throw new AppError("Falha ao reservar captura de mídia", 500, "MEDIA_CLAIM_ERROR", error);
    }
    return (data ?? []) as MediaCaptureJobRecord[];
  }

  async upload(path: string, bytes: Uint8Array, mimeType: string) {
    const { error } = await this.db.storage
      .from(MediaCaptureRepository.BUCKET)
      .upload(path, bytes, { contentType: mimeType, upsert: true });
    if (error) {
      throw new AppError("Falha ao salvar mídia privada", 500, "MEDIA_STORAGE_ERROR", error);
    }
  }

  async markCaptured(
    jobId: string,
    storagePath: string,
    mimeType: string,
    sizeBytes: number,
  ) {
    const { error } = await this.db.rpc("complete_media_capture", {
      p_job_id: jobId,
      p_storage_path: storagePath,
      p_mime_type: mimeType,
      p_size_bytes: sizeBytes,
    });
    if (error) {
      throw new AppError("Falha ao concluir captura de mídia", 500, "MEDIA_UPDATE_ERROR", error);
    }
  }

  async markFailed(jobId: string, message: string, retryable: boolean, maxAttempts: number) {
    const { error } = await this.db.rpc("fail_media_capture", {
      p_job_id: jobId,
      p_error: message.slice(0, 2_000),
      p_retryable: retryable,
      p_max_attempts: maxAttempts,
    });
    if (error) {
      throw new AppError("Falha ao registrar captura de mídia", 500, "MEDIA_UPDATE_ERROR", error);
    }
  }

  async createSignedUrl(workspaceId: string, mediaId: string, expiresInSeconds = 300) {
    const { data: media, error } = await this.db
      .from("lead_media")
      .select("storage_path,capture_status")
      .eq("workspace_id", workspaceId)
      .eq("id", mediaId)
      .maybeSingle();
    if (error) {
      throw new AppError("Falha ao localizar mídia", 500, "MEDIA_QUERY_ERROR", error);
    }
    if (!media || media.capture_status !== "captured" || !media.storage_path) {
      throw new AppError("Mídia ainda não está disponível", 404, "MEDIA_NOT_AVAILABLE");
    }
    if (!media.storage_path.startsWith(`${workspaceId}/`)) {
      throw new AppError("Ownership da mídia inválido", 403, "MEDIA_WORKSPACE_MISMATCH");
    }
    const { data, error: signedError } = await this.db.storage
      .from(MediaCaptureRepository.BUCKET)
      .createSignedUrl(media.storage_path, expiresInSeconds);
    if (signedError) {
      throw new AppError("Falha ao autorizar mídia", 500, "MEDIA_SIGN_ERROR", signedError);
    }
    return { url: data.signedUrl, expiresInSeconds };
  }
}
