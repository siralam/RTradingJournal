import type { Locale } from '../../common/locale';

export const BROKER_SYNC_NOTIFICATION_URL = '/broker-sync';

export interface BrokerSyncNotificationContent {
  title: string;
  body: string;
  url: string;
}

export function renderBrokerSyncNewItemsNotification(
  locale: Locale,
  count: number,
): BrokerSyncNotificationContent {
  switch (locale) {
    case 'zh-TW':
      return {
        title: '券商同步有新項目',
        body: `從 IBKR 同步了 ${count} 筆新項目等待審核。`,
        url: BROKER_SYNC_NOTIFICATION_URL,
      };
    case 'en':
    default: {
      const noun = count === 1 ? 'new item is' : 'new items are';
      return {
        title: 'New broker sync items',
        body: `${count} ${noun} ready for review from IBKR.`,
        url: BROKER_SYNC_NOTIFICATION_URL,
      };
    }
  }
}

export function renderBrokerTokenExpiredNotification(
  locale: Locale,
): BrokerSyncNotificationContent {
  switch (locale) {
    case 'zh-TW':
      return {
        title: 'IBKR 權杖已過期',
        body: '您的 IBKR Flex 權杖已過期，自動同步已暫停。請更新權杖以恢復同步。',
        url: BROKER_SYNC_NOTIFICATION_URL,
      };
    case 'en':
    default:
      return {
        title: 'IBKR token expired',
        body: 'Your IBKR Flex token has expired and auto-sync is paused. Update your token to resume syncing.',
        url: BROKER_SYNC_NOTIFICATION_URL,
      };
  }
}
