/**
 * Layer sets for agents and scripts: the tools around splitting one illustration into layers
 * (`@mochi-maker/art`'s layerset), on files. Nothing here calls an image model or the network; the
 * splitting itself is the caller's. docs/illustration.md describes the workflow.
 */
import type { FileSystem } from '@mochi-maker/core';
import { NodeFileSystem } from '@mochi-maker/core/node';
import {
  assembleLayerSet,
  checkLayerSet,
  cropCloseUpFile,
  encodePng,
  layerSetOverlay,
  layerSetPreview,
  prepareBaseFile,
  readLayerSet,
  type AssembleResult,
  type Box,
  type CheckOptions,
  type CropOptions,
  type LayerSetReport,
  type PrepareOptions,
} from '@mochi-maker/art';

interface Files {
  /** Default: the machine's file system. */
  fs?: FileSystem;
}

export interface LayerCheck {
  report: LayerSetReport;
  /** The set over its original, as a PNG: bare in red, outside in blue, different in yellow. */
  overlay: Uint8Array;
  /** The visible layers composited, as a PNG. */
  preview: Uint8Array;
}

export const layers = {
  /**
   * The base picture for splitting: checks that its background is removed, trims it, adds a
   * margin and, with a size, scales it to that size exactly.
   */
  prepare(path: string, out: string, options: PrepareOptions & Files = {}) {
    const { fs = new NodeFileSystem(), ...o } = options;
    return prepareBaseFile(fs, path, out, o);
  },

  /**
   * A close-up of a box of the picture, written with a crop record (`.crop.json`) that puts
   * layers split from it back in place.
   */
  crop(path: string, box: Box, out: string, options: CropOptions & Files = {}) {
    const { fs = new NodeFileSystem(), ...o } = options;
    return cropCloseUpFile(fs, path, box, out, o);
  },

  /** Checks a set (a folder with `layerset.json`, or that file) and draws it over its original. */
  async check(
    path: string,
    options: CheckOptions & Files & { maxSize?: number } = {},
  ): Promise<LayerCheck> {
    const { fs = new NodeFileSystem(), maxSize, ...o } = options;
    const set = await readLayerSet(fs, path);
    return {
      report: checkLayerSet(set, o),
      overlay: encodePng(layerSetOverlay(set, { ...o, maxSize })),
      preview: encodePng(layerSetPreview(set, maxSize)),
    };
  },

  /** Writes the set as a PNG folder with `layers.json`, which `importArt` takes. */
  async assemble(
    path: string,
    out: string,
    options: CheckOptions & Files & { force?: boolean; allowErrors?: boolean } = {},
  ): Promise<AssembleResult> {
    const { fs = new NodeFileSystem(), ...o } = options;
    return assembleLayerSet(fs, await readLayerSet(fs, path), out, o);
  },
};
