// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** Read-only text viewer, the web reinterpretation of the launcher's
 * "Open Text Editor" (no upstream counterpart file; upstream shells out to
 * the OS text editor). Shows a project text file in a monospace modal. */

import { Button } from '@ziroeda/wx/controls.js';
import type { JSX } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { _ } from '@ziroeda/wx/translation.js';

export function TextViewerDialog({
  name,
  text,
  onClose,
}: {
  name: string;
  text: string;
  onClose: () => void;
}): JSX.Element {
  return (
    <DialogShim title={name} onClose={onClose}>
      <pre
        style={{
          margin: 0,
          padding: 12,
          maxHeight: 'calc(60vh / var(--ui-zoom, 1))',
          overflow: 'auto',
          fontSize: 12,
          lineHeight: 1.45,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}
      >
        {text}
      </pre>
      <div className="ze-modal-footer">
        <Button label={_('Close')} isDefault onClick={onClose} />
      </div>
    </DialogShim>
  );
}
