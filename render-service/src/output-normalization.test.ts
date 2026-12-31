import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadMasterPolicy, parseMasterPolicy } from "./master-policy.js";
import {
  buildNormalizationArgs,
  outputNeedsNormalization,
} from "./output-normalization.js";
import { isFastStart } from "./output-validation.js";

describe("publishable MP4 normalization", () => {
  it("builds a canonical social-video FFmpeg command", () => {
    const args = buildNormalizationArgs("rendered.mp4", "normalized.mp4", {
      fps: 30,
      hasAudio: true,
    });

    expect(args).toEqual(
      expect.arrayContaining([
        "-map",
        "0:v:0",
        "-map",
        "0:a:0",
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-level:v",
        "4.2",
        "-pix_fmt",
        "yuv420p",
        "-vf",
        "setsar=1,colorspace=all=bt709:iall=bt709:range=tv:irange=tv",
        "-g",
        "60",
        "-keyint_min",
        "60",
        "-sc_threshold",
        "0",
        "-flags:v",
        "+cgop",
        "-colorspace",
        "bt709",
        "-color_range",
        "tv",
        "-color_trc",
        "bt709",
        "-color_primaries",
        "bt709",
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-map_metadata",
        "-1",
        "-video_track_timescale",
        "90000",
        "normalized.mp4",
      ]),
    );
  });

  it("omits audio encoding while retaining a valid silent-video contract", () => {
    const args = buildNormalizationArgs("rendered.mp4", "normalized.mp4", {
      fps: 60,
      hasAudio: false,
    });

    expect(args).toContain("-g");
    expect(args[args.indexOf("-g") + 1]).toBe("120");
    expect(args).not.toContain("-c:a");
  });

  it("uses the shared policy for normalization settings", () => {
    const basePolicy = loadMasterPolicy();
    const policy = parseMasterPolicy({
      ...basePolicy,
      profile: "baseline",
      h264_level: "5.1",
      pixel_format: "yuv444p",
      color_range: "pc",
      color_space: "bt2020nc",
      color_transfer: "smpte2084",
      color_primaries: "bt2020",
      audio_codec: "libopus",
      audio_sample_rate: 44100,
      audio_channels: 1,
      audio_bitrate: "128k",
      gop_seconds: 1,
      faststart: false,
    });
    const args = buildNormalizationArgs(
      "rendered.mp4",
      "normalized.mp4",
      { fps: 30, hasAudio: true },
      policy,
    );

    expect(args).toEqual(
      expect.arrayContaining([
        "-profile:v",
        "baseline",
        "-level:v",
        "5.1",
        "-pix_fmt",
        "yuv444p",
        "-vf",
        "setsar=1,colorspace=all=bt2020nc:iall=bt2020nc:range=pc:irange=pc",
        "-colorspace",
        "bt2020nc",
        "-color_range",
        "pc",
        "-color_trc",
        "smpte2084",
        "-color_primaries",
        "bt2020",
        "-c:a",
        "libopus",
        "-ar",
        "44100",
        "-ac",
        "1",
        "-b:a",
        "128k",
        "-g",
        "30",
      ]),
    );
    expect(args).not.toContain("-movflags");
  });

  it("can remux audio without re-encoding the rendered video", () => {
    const args = buildNormalizationArgs("rendered.mp4", "normalized.mp4", {
      fps: 30,
      hasAudio: true,
      preserveVideo: true,
    });

    expect(args).toEqual(
      expect.arrayContaining([
        "-map",
        "0:v:0",
        "-c:v",
        "copy",
        "-colorspace",
        "bt709",
        "-color_range",
        "tv",
        "-color_trc",
        "bt709",
        "-color_primaries",
        "bt709",
        "-map",
        "0:a:0",
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
      ]),
    );
    expect(args).not.toContain("libx264");
    expect(args).not.toContain("-crf");
  });

  it("skips normalization for a policy-compliant fast-start output", () => {
    const policy = loadMasterPolicy();
    const probe = {
      streams: [
        {
          codec_type: "video",
          codec_name: policy.codec,
          profile: policy.profile,
          pix_fmt: policy.pixel_format,
          width: 1080,
          height: 1920,
          avg_frame_rate: "30/1",
          sample_aspect_ratio: "1:1",
          color_range: policy.color_range,
          color_space: policy.color_space,
          color_transfer: policy.color_transfer,
          color_primaries: policy.color_primaries,
          duration: "4",
        },
        {
          codec_type: "audio",
          codec_name: policy.audio_codec,
          sample_rate: String(policy.audio_sample_rate),
          channels: policy.audio_channels,
          bit_rate: "192000",
        },
      ],
      format: { duration: "4" },
    };
    const expected = {
      width: 1080,
      height: 1920,
      fps: 30,
      durationSeconds: 4,
      requireAudio: true,
      toneMappedToSdr: true,
    };

    expect(outputNeedsNormalization(probe, expected, policy, true)).toBe(false);
    expect(outputNeedsNormalization(probe, expected, policy, false)).toBe(true);
  });

  it("normalizes outputs that are missing BT.709 SDR color metadata", () => {
    const policy = loadMasterPolicy();
    const probe = {
      streams: [
        {
          codec_type: "video",
          codec_name: policy.codec,
          profile: policy.profile,
          pix_fmt: policy.pixel_format,
          width: 1080,
          height: 1920,
          avg_frame_rate: "30/1",
          sample_aspect_ratio: "1:1",
          color_range: policy.color_range,
          color_space: policy.color_space,
          color_transfer: "unknown",
          color_primaries: policy.color_primaries,
          duration: "4",
        },
        {
          codec_type: "audio",
          codec_name: policy.audio_codec,
          sample_rate: String(policy.audio_sample_rate),
          channels: policy.audio_channels,
          bit_rate: "192000",
        },
      ],
      format: { duration: "4" },
    };

    expect(
      outputNeedsNormalization(
        probe,
        {
          width: 1080,
          height: 1920,
          fps: 30,
          durationSeconds: 4,
          requireAudio: true,
          toneMappedToSdr: true,
        },
        policy,
        true,
      ),
    ).toBe(true);
  });

  it("checks fast-start metadata with a bounded file read", () => {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), "openshorts-faststart-"),
    );
    const filePath = path.join(directory, "rendered.mp4");
    const ftyp = Buffer.from([
      0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const moov = Buffer.from([
      0, 0, 0, 16, 0x6d, 0x6f, 0x6f, 0x76, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const mdat = Buffer.alloc(2 * 1024 * 1024 + 8);
    mdat.writeUInt32BE(0, 0);
    mdat.write("mdat", 4, "ascii");
    fs.writeFileSync(filePath, Buffer.concat([ftyp, moov, mdat]));

    const readSync = vi.spyOn(fs, "readSync");
    try {
      expect(isFastStart(filePath)).toBe(true);
      expect(readSync).toHaveBeenCalled();
      expect(readSync.mock.calls[0]?.[3]).toBeLessThan(
        fs.statSync(filePath).size,
      );
    } finally {
      readSync.mockRestore();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
