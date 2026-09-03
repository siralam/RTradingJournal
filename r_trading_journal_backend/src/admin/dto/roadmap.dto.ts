import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDefined,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsStorableText } from '../../common/validators/is-storable-text.validator';
import {
  ROADMAP_DESCRIPTION_MAX,
  ROADMAP_MAX_ITEMS,
  ROADMAP_TIME_LABEL_MAX,
  ROADMAP_TITLE_MAX,
} from '../../roadmap/roadmap.constants';
import { RoadmapItemDto } from '../../roadmap/dto';

/**
 * One language variant of a roadmap item.
 *
 * `@IsStorableText` is not decoration: a string can pass `@MaxLength` while
 * containing a NUL byte or an unpaired surrogate, and Postgres then aborts the
 * INSERT — turning an ordinary paste from an odd source into a 500 instead of
 * a 400. The admin is trusted, not infallible.
 *
 * Every field is TRIMMED before validation, because `@IsNotEmpty` alone
 * accepts `"   "` — a title of three spaces would pass the DTO, reach the
 * service, be trimmed to `""` there, and then hit the DB CHECK as a 500. The
 * trim belongs in front of the validators, so blank input is a 400.
 *
 * `title` is the ONLY required field. `timeLabel` and `description` are
 * independently optional, and blank collapses to null on the way in. An entry
 * may therefore be a bare title, and a zh-TW variant may translate the title
 * while leaving the body in English — the client already falls back per
 * field, so that half-translated state renders correctly and there is nothing
 * for this DTO to protect against by forbidding it.
 */
const trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

/**
 * Hands `@IsBoolean()` the value the CLIENT actually sent.
 *
 * The global pipe runs with `enableImplicitConversion`, which coerces to the
 * reflected type BEFORE validation — so the string "false" arrives at
 * `@IsBoolean()` as `true` and passes. On this particular field that turns an
 * "unpublish" request into a publish, which is why a strict boolean matters
 * here more than it would on an ordinary flag. Reading from the original
 * payload puts the raw value back in front of the validator.
 */
const strictBoolean = () =>
  Transform(
    ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key],
  );

export class RoadmapContentDto {
  @ApiProperty({
    description:
      'Free-text time label shown beside the timeline. Omit it, or send an ' +
      'empty string, for an entry with no date — the server stores null and ' +
      'the client renders no label (never a placeholder).',
    example: 'Q4 2026',
    required: false,
  })
  @IsOptional()
  @trim()
  @IsString()
  @IsStorableText()
  @MaxLength(ROADMAP_TIME_LABEL_MAX)
  timeLabel?: string;

  @ApiProperty({ example: 'Multi-portfolio support' })
  @trim()
  @IsString()
  @IsNotEmpty()
  @IsStorableText()
  @MaxLength(ROADMAP_TITLE_MAX)
  title: string;

  @ApiProperty({
    description:
      'Plain multi-line text. Never markdown, never HTML. Optional: omit ' +
      'it, or send an empty string, for a title-only entry — the server ' +
      'stores null and the client renders no paragraph.',
    example: 'Track several portfolios under one account.',
    required: false,
  })
  @IsOptional()
  @trim()
  @IsString()
  @IsStorableText()
  @MaxLength(ROADMAP_DESCRIPTION_MAX)
  description?: string;
}

/**
 * Body of `POST /admin/roadmap`.
 *
 * Nested per language on the wire, flat columns in the DB (ADR-75). The
 * nesting is what makes "no zh-TW variant at all" ONE state instead of three
 * independently-null fields that could disagree — the same shape
 * `CreateAnnouncementDto` uses for the same reason.
 */
export class CreateRoadmapItemDto {
  @ApiProperty({ type: RoadmapContentDto })
  @IsDefined()
  // @IsObject is NOT redundant with @ValidateNested: given an ARRAY,
  // @ValidateNested validates the ELEMENTS, so `[]` satisfies it vacuously
  // and the field reaches the service as an array — where reading `.title`
  // off it is a 500 on input the API declared valid.
  @IsObject()
  @ValidateNested()
  @Type(() => RoadmapContentDto)
  en: RoadmapContentDto;

  @ApiProperty({
    type: RoadmapContentDto,
    required: false,
    nullable: true,
    description:
      'Optional Traditional Chinese variant. Absent means the zh-TW reader ' +
      'sees the `en` text; the admin list marks such items so the gap stays ' +
      'visible. On a PATCH the three states are distinct: OMITTED leaves the ' +
      'stored translation alone, an OBJECT replaces it, and explicit `null` ' +
      'CLEARS it. Clearing needs its own spelling because a variant still ' +
      'requires its `title` — a blank title is rejected, not read as ' +
      '"remove this".',
  })
  // Skip nested validation for the explicit `null` clear signal; without this
  // the required title inside would reject it.
  @ValidateIf(
    (o: CreateRoadmapItemDto) => o.zhTW !== undefined && o.zhTW !== null,
  )
  // See `en` above — without this, `zhTW: []` would pass validation and
  // silently CLEAR the translation through a spelling the contract says does
  // not exist (only `null` clears).
  @IsObject()
  @ValidateNested()
  @Type(() => RoadmapContentDto)
  zhTW?: RoadmapContentDto | null;

  @ApiProperty({
    description:
      'Defaults to false: a new item is a draft until it is explicitly ' +
      'published, so a typo is never live first.',
    required: false,
    default: false,
  })
  // @ValidateIf, NOT @IsOptional: class-validator's @IsOptional treats `null`
  // and `undefined` as the same "absent", so an explicit `null` would skip
  // @IsBoolean and reach Prisma, which rejects it on a non-nullable column —
  // a 500 on input the API said was fine. Only `undefined` means absent here.
  @ValidateIf((o: CreateRoadmapItemDto) => o.isPublished !== undefined)
  @strictBoolean()
  @IsBoolean()
  isPublished?: boolean;
}

/**
 * Body of `PATCH /admin/roadmap/:id`.
 *
 * Written out rather than `PartialType(CreateRoadmapItemDto)`, and that is the
 * whole point: `PartialType` stamps `@IsOptional()` onto every field, and
 * `@IsOptional()` treats `null` exactly like `undefined`. This DTO needs the
 * two kept apart —
 *
 *   `zhTW` omitted → leave the stored translation alone
 *   `zhTW` object  → replace it
 *   `zhTW: null`   → CLEAR it
 *
 * — so a validator that erases the difference would either make clearing
 * impossible or turn `{ en: null }` into a silent no-op that answers 200.
 * `@ValidateIf(field !== undefined)` is what says "absent means undefined,
 * and nothing else".
 *
 * Clearing needs its own spelling because a variant still requires its
 * `title`: a blank title is a 400, never "remove this".
 */
export class UpdateRoadmapItemDto {
  @ApiProperty({ type: RoadmapContentDto, required: false })
  @ValidateIf((o: UpdateRoadmapItemDto) => o.en !== undefined)
  // Present-but-null is a mistake worth a 400: silently ignoring it would
  // report success for a write that never happened.
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => RoadmapContentDto)
  en?: RoadmapContentDto;

  @ApiProperty({
    type: RoadmapContentDto,
    required: false,
    nullable: true,
    description:
      'Omit to leave unchanged, send an object to replace, send ' +
      'null to clear. A blank title is rejected, not read as "remove".',
  })
  @ValidateIf(
    (o: UpdateRoadmapItemDto) => o.zhTW !== undefined && o.zhTW !== null,
  )
  @IsObject()
  @ValidateNested()
  @Type(() => RoadmapContentDto)
  zhTW?: RoadmapContentDto | null;

  @ApiProperty({ required: false })
  @ValidateIf((o: UpdateRoadmapItemDto) => o.isPublished !== undefined)
  @strictBoolean()
  @IsBoolean()
  isPublished?: boolean;
}

/**
 * Body of `POST /admin/roadmap/reorder` — the whole ordering, not a delta.
 *
 * A per-row `sortOrder` PATCH would be N requests with N intermediate states,
 * and a stale tab could silently drop an item out of the order. Sending the
 * full set makes the operation one atomic write and makes staleness
 * detectable, because the server can compare the set it was given against the
 * set that exists.
 */
export class ReorderRoadmapDto {
  @ApiProperty({
    description: 'Every non-deleted item id, in the order they should appear.',
    type: [String],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(ROADMAP_MAX_ITEMS)
  // Trimmed like every other string in this file. A whitespace-only id is
  // harmless either way — it cannot match the live set, so it lands on
  // ROADMAP_REORDER_STALE — but leaving one field untrimmed is how the next
  // reader concludes the rule is optional.
  @Transform(({ value }: { value: unknown }): unknown =>
    Array.isArray(value)
      ? (value as unknown[]).map((id) =>
          typeof id === 'string' ? id.trim() : id,
        )
      : value,
  )
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  ids: string[];
}

/**
 * One item as `GET /admin/roadmap` returns it: the user-facing shape plus the
 * management state the timeline deliberately hides.
 */
export class AdminRoadmapItemDto extends RoadmapItemDto {
  @ApiProperty({ description: 'Ascending — 0 is the top of the timeline.' })
  sortOrder: number;

  @ApiProperty()
  isPublished: boolean;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

/**
 * Machine-readable error code on the reorder path. The admin client switches
 * on it to tell the difference between "your list is out of date, refetching"
 * and a generic failure, so it is part of the API contract.
 */
export const ROADMAP_REORDER_STALE = 'ROADMAP_REORDER_STALE';

/**
 * Create refused because the roadmap already holds `ROADMAP_MAX_ITEMS` live
 * items.
 *
 * The ceiling has to bind at WRITE time, not only at read time. Left
 * unenforced it is not a safety bound at all: past 200 items the user-facing
 * read starts dropping entries, and `POST /admin/roadmap/reorder` becomes
 * permanently impossible — the full id set trips `@ArrayMaxSize` and returns a
 * generic 400, so the documented "refetch and retry" recovery can never
 * converge. Refusing the 201st create keeps all three layers agreeing.
 */
export const ROADMAP_FULL = 'ROADMAP_FULL';
