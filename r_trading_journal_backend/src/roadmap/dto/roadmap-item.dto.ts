import { ApiProperty } from '@nestjs/swagger';

/**
 * One roadmap entry as the user-facing `GET /roadmap` returns it.
 *
 * Both language variants cross the wire RAW — the API does not resolve a
 * language for the caller (convention #15: don't model the response on how it
 * will be displayed). The client picks by its active `i18n.language` and falls
 * back to the `en` variant when the zh-TW one is absent, which also means
 * switching language is instant with no refetch.
 *
 * `titleEn` is the only field guaranteed present. The other five are
 * independently nullable, and the client resolves each one on its own — so a
 * Chinese title above an English body is a normal half-translated entry, not
 * a broken one.
 *
 * "Absent" has exactly ONE representation on this wire: `null`. The admin
 * write path normalises a blank or whitespace-only input to `null`, so a
 * zh-TW field is never the empty string — otherwise "translated to nothing"
 * and "not translated" would be two spellings of the same state, and the
 * client's fallback, the admin's "missing 中文" marker and this DTO would each
 * be free to disagree about which one a `""` is
 * (`.agent/rules/frontend_conventions.md` — emptiness is not absence). The
 * client still trims before testing, as cheap defence rather than as a second
 * definition.
 *
 * `sortOrder` and `isPublished` are deliberately ABSENT: the array order is
 * the contract, and the admin's staging state is not the user's business.
 */
export class RoadmapItemDto {
  @ApiProperty({ example: '2f1c0a3e-6d1b-4c2a-9f77-5e0f0f1b2c3d' })
  id: string;

  @ApiProperty({
    description:
      'Free-text time label shown beside the timeline. `null` means this ' +
      'entry has no date attached — render no label, never a placeholder.',
    example: 'Q4 2026',
    nullable: true,
  })
  timeLabelEn: string | null;

  @ApiProperty({ example: '2026 第四季', nullable: true })
  timeLabelZhTw: string | null;

  @ApiProperty({ example: 'Multi-portfolio support' })
  titleEn: string;

  @ApiProperty({ example: '多組合支援', nullable: true })
  titleZhTw: string | null;

  @ApiProperty({
    description:
      'Plain multi-line text. Rendered with `whitespace-pre-wrap` as TEXT — ' +
      'never as HTML or markdown. `null` means this entry is a title only — ' +
      'render no paragraph, never a placeholder.',
    example: 'Track several portfolios under one account.',
    nullable: true,
  })
  descriptionEn: string | null;

  @ApiProperty({ example: '在同一個帳戶下追蹤多個投資組合。', nullable: true })
  descriptionZhTw: string | null;
}
