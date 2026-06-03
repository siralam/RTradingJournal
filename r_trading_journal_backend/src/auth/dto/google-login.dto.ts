import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

// Google ID tokens are JWTs of ~1–2 KB in practice. 8 KB is a generous
// upper bound that comfortably fits any legitimate Google-issued token
// (even with extra claims) and stops a megabyte-sized payload from
// reaching google-auth-library's signature verifier on every request.
export const MAX_GOOGLE_ID_TOKEN_LENGTH = 8192;

export class GoogleLoginDto {
  @ApiProperty({
    description:
      'Google Identity Services ID token (JWT) returned by the GIS popup on the frontend.',
    example: 'eyJhbGciOiJSUzI1NiIsImtpZCI6Ijg...',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_GOOGLE_ID_TOKEN_LENGTH)
  idToken!: string;

  @ApiProperty({
    description:
      'IANA timezone captured from the browser. Used ONLY when this Google ' +
      'sign-in CREATES a new account (seeds UserSettings.timezone); ignored for ' +
      'returning users. Canonicalised server-side; invalid/absent falls back to UTC.',
    example: 'Asia/Hong_Kong',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;
}
