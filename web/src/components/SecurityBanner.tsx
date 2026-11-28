import { SafetyCertificateOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, Typography } from 'antd';
import type { MessageSecurity, SecuritySignal } from '../api';
import { t } from '../i18n';

const WEAK_SIGNALS = new Set(['first_contact', 'urgency']);

function formatSignal(s: SecuritySignal): string {
  const fn = t.security.signals[s.code];
  return fn ? fn(s.params ?? {}) : s.code;
}

/** 邮件钓鱼与安全警示横幅：safe 或只有弱信号（首次联系、催促）时不显示 */
export function SecurityBanner({ security }: { security: MessageSecurity }) {
  if (security.verdict === 'safe') return null;
  const hasStrong = security.signals.some((s) => !WEAK_SIGNALS.has(s.code));
  if (!hasStrong) return null;

  const dangerous = security.verdict === 'dangerous';
  return (
    <Alert
      type={dangerous ? 'error' : 'warning'}
      showIcon
      icon={dangerous ? <WarningOutlined /> : <SafetyCertificateOutlined />}
      title={dangerous ? t.security.titleDangerous : t.security.titleSuspicious}
      style={{ marginBottom: 12 }}
      description={
        <div>
          <ul style={{ margin: '4px 0 6px', paddingInlineStart: 18 }}>
            {security.signals.map((s) => (
              <li key={s.code}>{formatSignal(s)}</li>
            ))}
          </ul>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t.security.advice}
          </Typography.Text>
        </div>
      }
    />
  );
}
