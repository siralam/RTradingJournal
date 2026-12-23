import { BrokerProvider } from '@prisma/client';
import type { Locale } from '../../common/locale';

export const BROKER_SYNC_NOTIFICATION_URL = '/broker-sync';

export interface BrokerSyncNotificationContent {
  title: string;
  body: string;
  url: string;
}

function brokerDisplayName(provider: BrokerProvider, locale: Locale): string {
  if (provider === BrokerProvider.FUTU) {
    return locale === 'zh-TW' ? '富途牛牛（香港）' : 'Futu (HK)';
  }
  return 'IBKR';
}

export function renderBrokerSyncNewItemsNotification(
  locale: Locale,
  count: number,
  provider: BrokerProvider = BrokerProvider.IBKR,
  autoApprovedCount = 0,
): BrokerSyncNotificationContent {
  const broker = brokerDisplayName(provider, locale);
  if (autoApprovedCount > 0 && count === 0) {
    switch (locale) {
      case 'zh-TW':
        return {
          title: '券商同步已自動匯入',
          body: `已從 ${broker} 自動匯入 ${autoApprovedCount} 筆新項目。`,
          url: BROKER_SYNC_NOTIFICATION_URL,
        };
      case 'en':
      default: {
        const noun = autoApprovedCount === 1 ? 'new item' : 'new items';
        return {
          title: 'Broker sync auto-imported',
          body: `Auto-imported ${autoApprovedCount} ${noun} from ${broker}.`,
          url: BROKER_SYNC_NOTIFICATION_URL,
        };
      }
    }
  }
  if (autoApprovedCount > 0 && count > 0) {
    switch (locale) {
      case 'zh-TW':
        return {
          title: '券商同步已完成',
          body: `已從 ${broker} 自動匯入 ${autoApprovedCount} 筆項目，另有 ${count} 筆等待審核。`,
          url: BROKER_SYNC_NOTIFICATION_URL,
        };
      case 'en':
      default: {
        const importedNoun = autoApprovedCount === 1 ? 'item' : 'items';
        const reviewNoun = count === 1 ? 'item needs' : 'items need';
        return {
          title: 'Broker sync completed',
          body: `Auto-imported ${autoApprovedCount} ${importedNoun} from ${broker}; ${count} ${reviewNoun} review.`,
          url: BROKER_SYNC_NOTIFICATION_URL,
        };
      }
    }
  }
  switch (locale) {
    case 'zh-TW':
      return {
        title: '券商同步有新項目',
        body: `從 ${broker} 同步了 ${count} 筆新項目等待審核。`,
        url: BROKER_SYNC_NOTIFICATION_URL,
      };
    case 'en':
    default: {
      const noun = count === 1 ? 'new item is' : 'new items are';
      return {
        title: 'New broker sync items',
        body: `${count} ${noun} ready for review from ${broker}.`,
        url: BROKER_SYNC_NOTIFICATION_URL,
      };
    }
  }
}

export function renderBrokerTokenExpiredNotification(
  locale: Locale,
  provider: BrokerProvider = BrokerProvider.IBKR,
): BrokerSyncNotificationContent {
  const broker = brokerDisplayName(provider, locale);
  const credentialLabelEn =
    provider === BrokerProvider.FUTU ? 'Futu OpenAPI key' : 'IBKR Flex token';
  const credentialLabelZh =
    provider === BrokerProvider.FUTU ? '富途 OpenAPI 金鑰' : 'IBKR Flex 權杖';
  switch (locale) {
    case 'zh-TW':
      return {
        title: `${broker} 憑證已過期或失效`,
        body: `您的${credentialLabelZh}已過期或驗證失敗，自動同步已暫停。請更新憑證以恢復同步。`,
        url: BROKER_SYNC_NOTIFICATION_URL,
      };
    case 'en':
    default:
      return {
        title: `${broker} credentials expired`,
        body: `Your ${credentialLabelEn} has expired or failed verification and auto-sync is paused. Update your credentials to resume syncing.`,
        url: BROKER_SYNC_NOTIFICATION_URL,
      };
  }
}
