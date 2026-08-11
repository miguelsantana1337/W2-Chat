import { describe, expect, it } from "vitest";

import { AppError } from "../src/lib/app-error.js";
import { MediaCaptureWorker } from "../src/services/media-capture-worker.js";
import {
  downloadPrivateImage,
  MediaCaptureError,
} from "../src/services/media-downloader.js";
import type { MediaCaptureJobRecord } from "../src/types/domain.js";

const publicLookup = async () => [{ address: "31.13.70.1", family: 4 }];
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43]);

describe("download privado de mídia", () => {
  it("aceita imagem real compatível com header em host allowlisted", async () => {
    const result = await downloadPrivateImage("https://scontent.fixture.fbcdn.net/proof.jpg", {
      lookupImpl: publicLookup,
      fetchImpl: async () => new Response(jpeg, {
        status: 200,
        headers: { "content-type": "image/jpeg", "content-length": String(jpeg.byteLength) },
      }),
    });

    expect(result.mimeType).toBe("image/jpeg");
    expect(result.sizeBytes).toBe(jpeg.byteLength);
  });

  it("bloqueia host fora da allowlist e endereço privado", async () => {
    await expect(
      downloadPrivateImage("https://attacker.example/proof.jpg", {
        lookupImpl: publicLookup,
      }),
    ).rejects.toMatchObject({ code: "MEDIA_HOST_BLOCKED", retryable: false });

    await expect(
      downloadPrivateImage("https://scontent.fixture.fbcdn.net/proof.jpg", {
        lookupImpl: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    ).rejects.toMatchObject({ code: "MEDIA_SSRF_BLOCKED", retryable: false });
  });

  it("revalida redirect e impede salto para rede não autorizada", async () => {
    await expect(
      downloadPrivateImage("https://scontent.fixture.fbcdn.net/proof.jpg", {
        lookupImpl: publicLookup,
        fetchImpl: async () => new Response(null, {
          status: 302,
          headers: { location: "https://localhost/internal" },
        }),
      }),
    ).rejects.toMatchObject({ code: "MEDIA_HOST_BLOCKED" });
  });

  it("recusa tamanho e conteúdo divergente", async () => {
    await expect(
      downloadPrivateImage("https://scontent.fixture.fbcdn.net/proof.jpg", {
        lookupImpl: publicLookup,
        maxBytes: 4,
        fetchImpl: async () => new Response(jpeg, {
          headers: { "content-type": "image/jpeg" },
        }),
      }),
    ).rejects.toMatchObject({ code: "MEDIA_TOO_LARGE" });

    await expect(
      downloadPrivateImage("https://scontent.fixture.fbcdn.net/proof.jpg", {
        lookupImpl: publicLookup,
        fetchImpl: async () => new Response(new TextEncoder().encode("not-an-image"), {
          headers: { "content-type": "image/jpeg" },
        }),
      }),
    ).rejects.toMatchObject({ code: "MEDIA_TYPE_MISMATCH" });
  });
});

function mediaJob(): MediaCaptureJobRecord {
  return {
    id: "00000000-0000-4000-8000-000000000030",
    workspace_id: "00000000-0000-4000-8000-000000000100",
    lead_media_id: "00000000-0000-4000-8000-000000000031",
    lead_id: "00000000-0000-4000-8000-000000000032",
    source_url: "https://scontent.fixture.fbcdn.net/proof.jpg",
    attachment_index: 0,
    attempts: 1,
  };
}

function mediaStore(job: MediaCaptureJobRecord) {
  let claimed = false;
  const calls = {
    uploads: [] as string[],
    captured: [] as string[],
    failed: [] as Array<[string, string, boolean, number]>,
  };
  return {
    calls,
    store: {
      claim: async () => {
        if (claimed) return [];
        claimed = true;
        return [job];
      },
      upload: async (path: string) => {
        calls.uploads.push(path);
      },
      markCaptured: async (id: string) => {
        calls.captured.push(id);
      },
      markFailed: async (id: string, message: string, retryable: boolean, max: number) => {
        calls.failed.push([id, message, retryable, max]);
      },
    },
  };
}

describe("media capture worker", () => {
  it("usa path determinístico e conclui depois do upload", async () => {
    const job = mediaJob();
    const { store, calls } = mediaStore(job);
    const worker = new MediaCaptureWorker(store as never, async () => ({
      bytes: jpeg,
      mimeType: "image/jpeg",
      sizeBytes: jpeg.byteLength,
    }));

    expect(await worker.runUntilIdle()).toBe(1);
    expect(calls.uploads).toEqual([
      `${job.workspace_id}/${job.lead_id}/${job.lead_media_id}.jpg`,
    ]);
    expect(calls.captured).toEqual([job.id]);
    expect(calls.failed).toEqual([]);
  });

  it("não repete erro terminal e permite retry de storage", async () => {
    const terminal = mediaStore(mediaJob());
    const terminalWorker = new MediaCaptureWorker(terminal.store as never, async () => {
      throw new MediaCaptureError("blocked", "MEDIA_SSRF_BLOCKED", false);
    });
    await terminalWorker.runUntilIdle();
    expect(terminal.calls.failed[0]?.[2]).toBe(false);

    const storage = mediaStore(mediaJob());
    storage.store.upload = async () => {
      throw new AppError("storage", 500, "MEDIA_STORAGE_ERROR");
    };
    const storageWorker = new MediaCaptureWorker(storage.store as never, async () => ({
      bytes: jpeg,
      mimeType: "image/jpeg",
      sizeBytes: jpeg.byteLength,
    }));
    await storageWorker.runUntilIdle();
    expect(storage.calls.failed[0]?.[2]).toBe(true);
  });
});
