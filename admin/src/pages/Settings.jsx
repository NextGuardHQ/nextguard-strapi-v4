import React, { useEffect, useState, useRef } from 'react';
import {
  Box, Button, Flex, Typography, TextInput, Loader,
} from '@strapi/design-system';
import { useFetchClient } from '@strapi/helper-plugin';

const PLUGIN_ID = 'nextguard';

function StatusBadge({ connected }) {
  return (
    <span
      style={{
        display       : 'inline-flex',
        alignItems    : 'center',
        gap           : '6px',
        padding       : '3px 10px',
        borderRadius  : '12px',
        fontSize      : '12px',
        fontWeight    : 600,
        background    : connected ? 'rgba(22,163,74,0.12)' : 'rgba(239,68,68,0.10)',
        color         : connected ? '#16a34a' : '#ef4444',
        border        : `1px solid ${connected ? 'rgba(22,163,74,0.3)' : 'rgba(239,68,68,0.2)'}`,
      }}
    >
      <span
        style={{
          width       : '7px',
          height      : '7px',
          borderRadius: '50%',
          background  : connected ? '#16a34a' : '#ef4444',
          flexShrink  : 0,
        }}
      />
      {connected ? 'Connected' : 'Not connected'}
    </span>
  );
}

export default function Settings() {
  const { get, post } = useFetchClient();

  const [settings, setSettings]     = useState(null);
  const [loading, setLoading]       = useState(true);
  const [apiKey, setApiKey]         = useState('');
  const [step, setStep]             = useState('idle'); // idle | requesting | code | syncing
  const [code, setCode]             = useState('');
  const [codeExpiry, setCodeExpiry] = useState(0);
  const [error, setError]           = useState('');
  const [success, setSuccess]       = useState('');
  const pollRef                     = useRef(null);

  const apiBase = `/api/${PLUGIN_ID}`;

  async function loadSettings() {
    try {
      const { data } = await get(`${apiBase}/settings`);
      setSettings(data);
    } catch { /* ignore */ }
    setLoading(false);
  }

  useEffect(() => {
    loadSettings();
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  async function handleRequestCode(e) {
    e.preventDefault();
    setError('');
    if (!apiKey.trim()) { setError('API key is required'); return; }
    setStep('requesting');
    try {
      const { data } = await post(`${apiBase}/request-code`, { apiKey: apiKey.trim() });
      setCode(data.code);
      setCodeExpiry(Math.floor(data.expiresIn / 60));
      setStep('code');
      startPolling(data.code);
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Could not get activation code');
      setStep('idle');
    }
  }

  function startPolling(activationCode) {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const { data } = await get(
          `${apiBase}/poll-status?code=${encodeURIComponent(activationCode)}&apiKey=${encodeURIComponent(apiKey.trim())}`
        );
        if (data.status === 'authorized') {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setStep('idle');
          setApiKey('');
          setCode('');
          setSuccess('Connected successfully!');
          await loadSettings();
        }
      } catch { /* keep polling */ }
    }, 3000);
  }

  async function handleSync() {
    setError('');
    setSuccess('');
    setStep('syncing');
    try {
      const { data } = await post(`${apiBase}/sync`, {});
      setSuccess(`Sync complete — ${data.components} packages sent to NextGuard.`);
      await loadSettings();
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Sync failed');
    }
    setStep('idle');
  }

  async function handleDisconnect() {
    setError('');
    setSuccess('');
    await post(`${apiBase}/disconnect`, {});
    setSettings(null);
    setSuccess('');
    await loadSettings();
  }

  if (loading) {
    return (
      <Box padding={8}>
        <Flex justifyContent="center">
          <Loader>Loading…</Loader>
        </Flex>
      </Box>
    );
  }

  const connected = settings?.connected;

  return (
    <Box padding={8} background="neutral100" minHeight="100vh">
      <Box maxWidth="600px">
        {/* Header */}
        <Flex justifyContent="space-between" alignItems="center" marginBottom={6}>
          <Box>
            <Typography variant="alpha">NextGuard</Typography>
            <Typography variant="epsilon" textColor="neutral600" style={{ display: 'block', marginTop: 4 }}>
              Continuous CVE monitoring for your Strapi packages
            </Typography>
          </Box>
          <StatusBadge connected={connected} />
        </Flex>

        {/* Alerts */}
        {error && (
          <Box
            padding={4} marginBottom={4} borderRadius="4px"
            background="danger100" borderColor="danger200" hasRadius
          >
            <Typography textColor="danger600" variant="omega">{error}</Typography>
          </Box>
        )}
        {success && (
          <Box
            padding={4} marginBottom={4} borderRadius="4px"
            background="success100" borderColor="success200" hasRadius
          >
            <Typography textColor="success600" variant="omega">{success}</Typography>
          </Box>
        )}

        {/* Connected state */}
        {connected ? (
          <Box
            padding={6} background="neutral0" shadow="tableShadow" hasRadius
            style={{ border: '1px solid rgba(0,0,0,0.08)' }}
          >
            <Typography variant="delta" marginBottom={4} style={{ display: 'block' }}>
              Connected to NextGuard
            </Typography>

            <Box marginBottom={2}>
              <Typography variant="omega" textColor="neutral600">Project</Typography>
              <Typography variant="omega" fontWeight="bold" style={{ marginLeft: 8 }}>
                {settings.projectName || settings.projectId}
              </Typography>
            </Box>

            {settings.lastSync && (
              <Box marginBottom={4}>
                <Typography variant="omega" textColor="neutral600">Last sync</Typography>
                <Typography variant="omega" style={{ marginLeft: 8 }}>
                  {new Date(settings.lastSync).toLocaleString()}
                </Typography>
              </Box>
            )}

            <Flex gap={2} marginTop={4}>
              <Button
                loading={step === 'syncing'}
                onClick={handleSync}
                disabled={step === 'syncing'}
              >
                Sync now
              </Button>
              <Button variant="danger-light" onClick={handleDisconnect}>
                Disconnect
              </Button>
            </Flex>
          </Box>
        ) : (
          /* Connect flow */
          <Box
            padding={6} background="neutral0" shadow="tableShadow" hasRadius
            style={{ border: '1px solid rgba(0,0,0,0.08)' }}
          >
            {step !== 'code' ? (
              <>
                <Typography variant="delta" marginBottom={2} style={{ display: 'block' }}>
                  Connect to NextGuard
                </Typography>
                <Typography variant="omega" textColor="neutral600" marginBottom={4} style={{ display: 'block' }}>
                  Enter your API key from{' '}
                  <a
                    href="https://nextguardhq.com/account"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: '#4945ff' }}
                  >
                    nextguardhq.com → Account → API Keys
                  </a>
                  . Requires Starter plan.
                </Typography>

                <form onSubmit={handleRequestCode}>
                  <Box marginBottom={4}>
                    <TextInput
                      label="API Key"
                      name="apiKey"
                      type="password"
                      placeholder="vs_pk_…"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      hint="Your NextGuard account API key (vs_pk_*)"
                    />
                  </Box>
                  <Button
                    type="submit"
                    loading={step === 'requesting'}
                    disabled={step === 'requesting'}
                  >
                    Get activation code
                  </Button>
                </form>
              </>
            ) : (
              /* Step 2: show code */
              <>
                <Typography variant="delta" marginBottom={2} style={{ display: 'block' }}>
                  Authorize connection
                </Typography>
                <Typography variant="omega" textColor="neutral600" marginBottom={4} style={{ display: 'block' }}>
                  Go to{' '}
                  <a
                    href="https://nextguardhq.com/account"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: '#4945ff' }}
                  >
                    nextguardhq.com → Account → Connected Devices
                  </a>{' '}
                  and enter this code (expires in {codeExpiry} min):
                </Typography>

                <Box
                  padding={4} marginBottom={4} hasRadius
                  style={{
                    background   : 'rgba(73,69,255,0.06)',
                    border       : '1px solid rgba(73,69,255,0.2)',
                    textAlign    : 'center',
                    letterSpacing: '8px',
                    fontSize     : '28px',
                    fontWeight   : 700,
                    fontFamily   : 'monospace',
                    color        : '#4945ff',
                  }}
                >
                  {code}
                </Box>

                <Flex alignItems="center" gap={3}>
                  <Loader small>Waiting for authorization…</Loader>
                  <Button
                    variant="tertiary"
                    onClick={() => {
                      if (pollRef.current) clearInterval(pollRef.current);
                      setStep('idle');
                      setCode('');
                    }}
                  >
                    Cancel
                  </Button>
                </Flex>
              </>
            )}
          </Box>
        )}

        {/* Info box */}
        <Box
          padding={4} marginTop={6} hasRadius
          style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid rgba(0,0,0,0.06)' }}
        >
          <Typography variant="pi" textColor="neutral500">
            NextGuard monitors your installed Strapi packages for known CVEs, misconfigurations,
            and security advisories. Syncs daily at 02:00 UTC automatically.
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}
