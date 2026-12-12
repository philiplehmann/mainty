import { type ReactNode, useId, useState } from "react";
import { Button, FileInput, FormError, Hint } from "./ui";

/** Matches the image limit in `src/server/files.ts`. */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/**
 * A preview with a file picker that uploads as soon as an image is chosen,
 * and a button to remove the current image.
 */
export function ImagePicker({
  label,
  preview,
  hint,
  hasImage,
  disabled = false,
  onUpload,
  onRemove,
  testId,
}: {
  /** Accessible name of the file picker, e.g. "Upload a logo". */
  label: string;
  preview: ReactNode;
  hint: ReactNode;
  hasImage: boolean;
  disabled?: boolean;
  /** Resolves true when the image was saved. */
  onUpload: (
    file: File,
    onError: (message: string) => void,
  ) => Promise<boolean>;
  onRemove: (onError: (message: string) => void) => Promise<boolean>;
  /** Prefix for the picker's `data-testid`s (`<testId>-upload`, `<testId>-remove`), for end-to-end tests. */
  testId?: string;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Remounting the input clears the chosen file after each attempt.
  const [inputKey, setInputKey] = useState(0);
  const hintId = useId();

  async function attempt(change: () => Promise<boolean>) {
    setError("");
    setBusy(true);
    try {
      await change();
    } finally {
      setBusy(false);
      setInputKey((key) => key + 1);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-4">
      {preview}
      <div className="grid min-w-0 flex-1 gap-2">
        <FileInput
          key={inputKey}
          aria-label={label}
          data-testid={testId && `${testId}-upload`}
          aria-describedby={hintId}
          accept="image/png,image/jpeg,image/webp,image/gif"
          disabled={disabled || busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (!file) return;
            if (file.size > MAX_IMAGE_BYTES) {
              setError("Images may be at most 2 MB.");
              setInputKey((key) => key + 1);
              return;
            }
            void attempt(() => onUpload(file, setError));
          }}
        />
        <div id={hintId}>
          <Hint>{hint}</Hint>
        </div>
        {hasImage && (
          <div>
            <Button
              size="sm"
              icon="trash"
              data-testid={testId && `${testId}-remove`}
              disabled={disabled || busy}
              onClick={() => void attempt(() => onRemove(setError))}
            >
              Remove
            </Button>
          </div>
        )}
        {error && <FormError>{error}</FormError>}
      </div>
    </div>
  );
}
