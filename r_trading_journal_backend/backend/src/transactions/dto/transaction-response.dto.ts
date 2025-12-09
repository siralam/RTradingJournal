export class TransactionResponseDto {
  id: string;
  userId: string;
  positionId: string;
  type: string;
  ticker: string;
  assetType: string;
  date: string;
  units: number | null;
  price: number | null;
  fees: number;
  amount: number;
  remarks: string | null;
  tags: string[];
  createdAt: string;
}

