import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Spin } from 'antd';
import type { ReactNode } from 'react';
import { api, type SecuritySettings, type SecuritySettingsResponse } from '../../../api';
import { t } from '../../../i18n';

const QUERY_KEY = ['security-settings'];
const URL = '/api/admin/security/settings';

/** 安全检测的四个页面共用一份设置；各页只提交自己改的字段（PATCH），互不覆盖 */
export function useSecuritySettings() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: () => api<SecuritySettingsResponse>(URL) });
  const save = async (patch: Partial<SecuritySettings>) => {
    const res = await api<SecuritySettingsResponse>(URL, { method: 'PATCH', body: patch });
    qc.setQueryData(QUERY_KEY, res);
    // 规则变了，风险邮件的数量、会话列表和详情跟着变
    void qc.invalidateQueries({ queryKey: ['stats'] });
    void qc.invalidateQueries({ queryKey: ['threads'] });
    void qc.invalidateQueries({ queryKey: ['thread'] });
    return res;
  };
  return { query, save };
}

/** 加载中、加载失败的统一处理，加载好了才渲染页面 */
export function SecurityLoader({
  query,
  children,
}: {
  query: ReturnType<typeof useSecuritySettings>['query'];
  children: (data: SecuritySettingsResponse) => ReactNode;
}) {
  if (query.isPending) return <Spin style={{ margin: 48 }} />;
  if (query.isError)
    return <Alert type="error" showIcon title={t.security.page.loadFailed} description={query.error.message} style={{ margin: 24 }} />;
  return <>{children(query.data)}</>;
}
