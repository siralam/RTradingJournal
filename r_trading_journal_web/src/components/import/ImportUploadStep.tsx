import type { ImportPositionMatching } from '../../types';
import { ImportFileFormatCard } from './ImportFileFormatCard';
import { ImportUploadCard } from './ImportUploadCard';

interface ImportUploadStepProps {
  timezone: string;
  matching: ImportPositionMatching;
  onTimezoneChange: (tz: string) => void;
  onMatchingChange: (matching: ImportPositionMatching) => void;
  onFile: (file: File) => void;
  error: string | null;
  onError: (message: string) => void;
}

/** Upload step: the file-format guide alongside the options + dropzone card. */
export function ImportUploadStep(props: ImportUploadStepProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-4 items-start">
      <ImportFileFormatCard />
      <ImportUploadCard {...props} />
    </div>
  );
}
