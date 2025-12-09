export class PositionResponseDto {
  id: string;
  userId: string;
  ticker: string;
  assetType: string;
  exchange: string;
  entryDate: string;
  exitDate: string | null;
  initialStopLoss: number | null;
  currentStopLoss: number | null;
  tags: string[];
  remarks: string | null;
  createdAt: string;
}

