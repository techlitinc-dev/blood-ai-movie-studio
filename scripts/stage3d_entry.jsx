import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  DirectorStudio,
  createInitialDraft,
  makeEmptyDraft,
  DEFAULT_SKY_COLOR,
} from '__TOPVIEW_SRC__/editor/packages/builder/src/index.ts';
import { setDefaultDracoDecoderPath } from '__TOPVIEW_SRC__/editor/packages/builder/src/engine/io/AssetLoader.ts';

setDefaultDracoDecoderPath('/stage3d/draco/');

export { createInitialDraft, makeEmptyDraft, DEFAULT_SKY_COLOR, setDefaultDracoDecoderPath };

export function mountStageStudio(container, opts) {
  const root = createRoot(container);
  const el = React.createElement(DirectorStudio, {
    adapter: opts.adapter,
    documentId: opts.documentId,
    className: opts.className || '',
    locale: opts.locale || 'en',
    autoSaveIntervalMs: opts.autoSaveIntervalMs ?? 4000,
    onClose: opts.onClose,
    onReady: opts.onReady,
    saveOnCloseInBackground: false,
  });
  root.render(el);
  return {
    unmount() {
      root.unmount();
    },
  };
}
