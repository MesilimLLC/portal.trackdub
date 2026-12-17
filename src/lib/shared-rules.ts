/**
 * Browser-side access to the pure rule modules in `amplify/shared/`.
 * Those modules have no AWS imports, so the portal reuses the same rules the
 * backend enforces instead of copying them.
 */
export {
  MAX_UPLOAD_BYTES,
  MP4_CONTENT_TYPE,
  validateUpload,
  type UploadValidation,
} from "../../amplify/shared/upload";
export {
  resolvePreset,
  sourcesOf,
  targetsFor,
  type LanguagePair,
} from "../../amplify/shared/catalog";
export { downloadActionsVisible, sortJobsNewestFirst } from "../../amplify/shared/ui-rules";
