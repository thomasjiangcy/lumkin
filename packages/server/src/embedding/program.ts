import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { freemem } from "node:os";
import { join } from "node:path";
import * as sea from "node:sea";

import { Tokenizer } from "@huggingface/tokenizers";
import { Effect } from "effect";
import type * as Onnx from "onnxruntime-node";

import { answerParent } from "#programs.ts";
import { unpacked } from "#unpacked.ts";
import { meanOf } from "./vectors.ts";

export type ModelFiles = {
  readonly weights: string;
  readonly tokenizer: string;
  readonly tokenizerConfig: string;
};

export type Start = ModelFiles & { readonly directory: string };
export type Ask = { readonly texts: ReadonlyArray<string> };
export type Answer = {
  readonly type: "embedded";
  readonly vectors: ReadonlyArray<Float32Array>;
};

const memoryNeeded = 700 * 1024 ** 2;
const mostTokens = 512;

const parsed = async (file: string) => JSON.parse(await readFile(file, "utf8"));

const load = async ({ directory, weights, tokenizer, tokenizerConfig }: Start) => {
  if (process.platform === "linux" && freemem() < memoryNeeded) {
    throw new Error("There isn't enough free memory");
  }
  const { InferenceSession, Tensor }: typeof Onnx = sea.isSea()
    ? createRequire(join(await unpacked(directory, "embed"), "package.json"))(
        "./node_modules/onnxruntime-node/dist/index.js",
      )
    : await import("onnxruntime-node");
  const session = await InferenceSession.create(weights, { intraOpNumThreads: 1 });
  const tokens = new Tokenizer(await parsed(tokenizer), await parsed(tokenizerConfig));

  const embed = async (text: string) => {
    const { ids } = tokens.encode(text, { truncation: true, max_length: mostTokens });
    const shape = [1, ids.length];
    const { last_hidden_state: states } = await session.run({
      input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), shape),
      attention_mask: new Tensor("int64", new BigInt64Array(ids.length).fill(1n), shape),
    });

    if (!(states?.data instanceof Float32Array)) {
      throw new Error("The model didn't answer with vectors");
    }

    return meanOf(states.data, ids.length);
  };

  return ({ texts }: Ask) =>
    Effect.map(
      Effect.forEach(texts, (text) => Effect.promise(() => embed(text))),
      (vectors): Answer => ({ type: "embedded", vectors }),
    );
};

export const answer = answerParent(load);
