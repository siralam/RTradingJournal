/**
 * Design-system primitives.
 *
 * Thin React wrappers around the component CSS in `src/styles/globals.css`.
 * Each primitive consumes semantic tokens from tokens.css — never reach
 * into primitives directly.
 *
 * Add new primitives here as they are needed by the in-scope dialogs.
 */

export { BrandMark, type BrandMarkProps } from './BrandMark';
export { Pill, type PillProps, type PillVariant } from './Pill';
export { TagChip, type TagChipProps } from './TagChip';
export { SectionLabel } from './SectionLabel';
export { Card, type CardProps } from './Card';
export { FilterChip, type FilterChipProps } from './FilterChip';
export { resolveTagColors, tagColorStyle, type TagColors } from './tag-hue';
export { CheckboxField, type CheckboxFieldProps } from './CheckboxField';
export { Segmented, type SegmentedOption } from './Segmented';
export {
  StatCard,
  StatCardSub,
  type StatCardProps,
  type StatTone,
} from './StatCard';
export { DeltaPill, type DeltaPillProps } from './DeltaPill';
export {
  AnnouncementBanner,
  AnnouncementBanners,
  type AnnouncementBannerProps,
  type AnnouncementBannersProps,
  type BannerItem,
  type BannerTone,
} from './AnnouncementBanner';
export { MeterBar, type MeterBarProps } from './MeterBar';
export { FitText } from './FitText';
export {
  DateRangeFilter,
  type DateRangePreset,
  type DateRangeValue,
  type DateRangePresetOption,
} from './DateRangeFilter';
