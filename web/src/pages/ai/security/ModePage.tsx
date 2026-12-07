import { CheckOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Flex, Switch, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { SecurityMode } from '../../../api';
import { SettingRow, SettingsPage } from '../../../components/SettingsPage';
import { useStats } from '../../../hooks/data';
import { t } from '../../../i18n';
import { SecurityLoader, useSecuritySettings } from './shared';

const MODES: SecurityMode[] = ['rules', 'ai', 'hybrid'];

function OverviewRow({ title, value, to, action }: { title: string; value: ReactNode; to: string; action: string }) {
  return (
    <SettingRow title={title}>
      <Flex align="center" justify="space-between" gap={12} wrap>
        <Typography.Text>{value}</Typography.Text>
        <Link to={to}>{action}</Link>
      </Flex>
    </SettingRow>
  );
}

/** 邮件安全 · 检测方式：选规则 / AI / 规则 + AI，并汇总当前的检测情况 */
export function SecurityModePage() {
  const { message } = App.useApp();
  const { query, save } = useSecuritySettings();
  const stats = useStats();
  const [saving, setSaving] = useState<SecurityMode | null>(null);
  const [savingJunk, setSavingJunk] = useState(false);
  const saveJunk = async (field: 'autoJunkDangerous' | 'autoJunkSpam', value: boolean) => {
    setSavingJunk(true);
    try { await save({ [field]: value }); message.success(t.common.saved); }
    catch (e) { message.error((e as Error).message); }
    finally { setSavingJunk(false); }
  };
  const p = t.security.page;

  // 检测方式不影响规则检测结果，切换后不用重算，点一下就保存
  const choose = async (mode: SecurityMode) => {
    setSaving(mode);
    try {
      await save({ mode });
      message.success(t.common.saved);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(null);
    }
  };

  return (
    <SettingsPage title={p.modeTitle} description={p.modeDescription}>
      <SecurityLoader query={query}>
        {({ settings, defaults, ai }) => {
          const current = saving ?? settings.mode;
          const aiWarning = !ai.ready ? p.aiNotReady : !ai.analysisEnabled ? p.aiNoAuto : null;
          const customized = settings.thresholds !== null || Object.keys(settings.weights).length > 0;
          const disabledCount = defaults.brands.filter((b) => settings.disabledBrands.includes(b.key)).length;
          return (
            <Flex vertical gap={16} style={{ maxWidth: 880 }}>
              <Card size="small" title={p.mode}>
                <div className="security-modes" role="radiogroup" aria-label={p.mode}>
                  {MODES.map((mode) => {
                    const on = current === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={saving !== null}
                        className={`gen-kind${on ? ' on' : ''}`}
                        onClick={() => !on && void choose(mode)}
                      >
                        <span>
                          <span className="pref-title">{p.modes[mode].title}</span>
                          <span className="pref-desc">{p.modes[mode].desc}</span>
                        </span>
                        {on && <CheckOutlined className="language-check" />}
                      </button>
                    );
                  })}
                </div>
                {current !== 'rules' && (
                  <Flex vertical gap={8} style={{ marginTop: 12 }}>
                    {aiWarning && (
                      <Alert
                        type="warning"
                        showIcon
                        title={aiWarning}
                        action={
                          <Link to={ai.ready ? '/ai/analysis' : '/ai/models'}>
                            <Button size="small">{p.goAi}</Button>
                          </Link>
                        }
                      />
                    )}
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {p.existingNote}
                    </Typography.Text>
                  </Flex>
                )}
              </Card>

              <Card size="small" title={p.autoJunkTitle} styles={{ body: { paddingBlock: 0 } }}>
                <div className="setting-rows">
                  <SettingRow title={p.autoJunkDangerous} desc={p.autoJunkDangerousDesc}><Switch checked={settings.autoJunkDangerous} disabled={savingJunk} onChange={(v) => void saveJunk('autoJunkDangerous', v)} /></SettingRow>
                  <SettingRow title={p.autoJunkSpam} desc={p.autoJunkSpamDesc}><Switch checked={settings.autoJunkSpam} disabled={savingJunk} onChange={(v) => void saveJunk('autoJunkSpam', v)} /></SettingRow>
                  <Alert type="info" showIcon title={p.autoJunkNote} style={{ marginBlock: 12 }} />
                </div>
              </Card>
              <Card size="small" title={p.overview} styles={{ body: { paddingBlock: 0 } }}>
                <div className="setting-rows">
                  <OverviewRow
                    title={p.riskyMail}
                    value={stats.data ? p.riskyCount(stats.data.riskyTotal, stats.data.riskyUnread) : '…'}
                    to="/mail?view=risky"
                    action={p.view}
                  />
                  <OverviewRow
                    title={p.rulePack}
                    value={p.rulePackInfo(defaults.version, customized)}
                    to="/security/rules"
                    action={p.manage}
                  />
                  <OverviewRow
                    title={p.brandsTitle}
                    value={p.brandsSummary(defaults.brands.length, disabledCount, settings.customBrands.length)}
                    to="/security/brands"
                    action={p.manage}
                  />
                  <OverviewRow
                    title={p.trustedTitle}
                    value={p.trustedCount(settings.trustedSenders.length)}
                    to="/security/trusted"
                    action={p.manage}
                  />
                </div>
              </Card>
            </Flex>
          );
        }}
      </SecurityLoader>
    </SettingsPage>
  );
}
