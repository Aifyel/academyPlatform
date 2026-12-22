import React, {useState} from 'react';
import {Container, Terminal, Database, CheckCircle2, AlertTriangle, Loader2, ArrowRight, Sparkles} from 'lucide-react';

const request = async (path, data = {}) => {
  const response = await fetch('/api' + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || body.message || 'Ошибка запроса');
  return body;
};

function StatusIcon({state}) {
  if (state === 'ok') return <CheckCircle2 size={17} aria-hidden="true"/>;
  if (state === 'busy') return <Loader2 size={17} className="spin" aria-hidden="true"/>;
  if (state === 'warn' || state === 'error') return <AlertTriangle size={17} aria-hidden="true"/>;
  return <Sparkles size={17} aria-hidden="true"/>;
}

export default function FirstSetup({runner, onCheckRunner, onCompleted}) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [dockerOk, setDockerOk] = useState(null);
  const [pg, setPg] = useState('unknown');
  const [pgMessage, setPgMessage] = useState('');
  const [skipped, setSkipped] = useState([]);

  const goState = busy === 'go' ? 'busy' : !runner ? 'unknown' : runner.available ? 'ok' : skipped.includes('go') ? 'skip' : 'warn';
  const goText = !runner
    ? 'Состояние локального Go ещё не проверено.'
    : runner.available
      ? `Найден локальный Go (${runner.goBinary || runner.goVersion || 'версия определена'}): задания будут выполняться прямо на вашем компьютере.`
      : runner.message || 'Локальный Go не найден.';
  const dockerState = busy === 'docker' ? 'busy' : dockerOk === null ? 'unknown' : dockerOk ? 'ok' : skipped.includes('docker') ? 'skip' : 'error';
  const dockerText = dockerOk === null
    ? 'Подключение к Docker ещё не проверено. Docker нужен только для PostgreSQL-лабораторий.'
    : dockerOk
      ? 'Docker работает: PostgreSQL-лаборатории смогут использовать локальный Docker.'
      : 'Docker недоступен. PostgreSQL-лаборатории работать не будут, но локальному Go для заданий Docker не нужен.';
  const pgState = busy === 'postgres' ? 'busy' : pg === 'ready' ? 'ok' : pg === 'missing' ? 'warn' : pg === 'unavailable' ? 'error' : skipped.includes('postgres') ? 'skip' : 'unknown';
  const pgText = pg === 'ready'
    ? 'Образ PostgreSQL найден: временная и постоянная базы готовы к созданию.'
    : pgMessage || 'Образ postgres:17 ещё не проверен.';

  const toggleSkip = step => setSkipped(current => current.includes(step) ? current.filter(item => item !== step) : [...current, step]);
  const skipButton = step => (
    <button type="button" className="text-link" disabled={!!busy} onClick={() => toggleSkip(step)}>
      {skipped.includes(step) ? 'Не пропускать этот шаг' : 'Пропустить шаг'}
    </button>
  );
  const checkGo = async () => {
    setBusy('go'); setError('');
    try { await onCheckRunner(); } catch (caught) { setError(caught.message); }
    finally { setBusy(''); }
  };
  const checkDocker = async () => {
    setBusy('docker'); setError('');
    try {
      const status = await request('/docker-postgres/status');
      setDockerOk(status.available === true || status.canDownload === true);
    } catch (caught) {
      setDockerOk(false);
      setError(caught.message);
    } finally { setBusy(''); }
  };
  const checkPostgres = async () => {
    setBusy('postgres'); setError('');
    try {
      const status = await request('/docker-postgres/status');
      if (status.available) { setPg('ready'); setPgMessage(''); }
      else if (status.canDownload) { setPg('missing'); setPgMessage(status.message || 'Образ postgres:17 не найден на этом компьютере.'); }
      else { setPg('unavailable'); setPgMessage(status.message || 'Docker недоступен.'); }
    } catch (caught) {
      setPg('unavailable'); setPgMessage(caught.message);
    } finally { setBusy(''); }
  };
  const downloadPostgres = async () => {
    setBusy('postgres'); setError('');
    try {
      await request('/docker-postgres/prepare', {confirmed: true});
      setPg('ready'); setPgMessage('');
    } catch (caught) {
      setPgMessage(caught.message);
    } finally { setBusy(''); }
  };
  const finish = async (forcedSkipped) => {
    setBusy('finish'); setError('');
    try {
      const result = await request('/first-setup/complete', {
        dockerAvailable: dockerOk,
        goReady: runner ? runner.available === true : null,
        postgresReady: pg === 'ready' ? true : pg === 'unknown' ? null : false,
        skipped: forcedSkipped || skipped,
      });
      onCompleted(result.setup);
    } catch (caught) {
      setError(caught.message);
    } finally { setBusy(''); }
  };

  return (
    <div className="setup-overlay">
      <div className="setup-modal" role="dialog" aria-modal="true" aria-labelledby="first-setup-title">
        <div className="setup-head">
          <span className="setup-badge"><Sparkles size={22}/></span>
          <div>
            <h2 id="first-setup-title">Первая настройка</h2>
            <p>Подключим локальный Go для заданий и Docker для PostgreSQL-лабораторий. Каждую проверку можно повторить позже в соответствующих разделах, а результат первой настройки сохранится в файл и окно больше не появится.</p>
          </div>
        </div>
        {error && <p className="error-banner" role="alert">{error}</p>}

        <section className="setup-step">
          <div className="setup-step-head"><Terminal size={19}/><h3>1. Go на вашем компьютере</h3></div>
          <p className={'setup-status ' + goState} role="status"><StatusIcon state={goState}/><span>{goText}</span></p>
          <p>Go Playground, упражнения и проекты выполняются локальным Go без Docker-контейнера. Если Go не установлен, это можно сделать позже — окно настройки больше не появится.</p>
          <div className="setup-actions-row">
            <button type="button" className="outline-btn" disabled={!!busy} onClick={checkGo} autoFocus>
              {busy === 'go' && <Loader2 size={15} className="spin"/>} Проверить Go
            </button>
            {skipButton('go')}
          </div>
        </section>

        <section className="setup-step">
          <div className="setup-step-head"><Container size={19}/><h3>2. Docker для PostgreSQL</h3></div>
          <p className={'setup-status ' + dockerState} role="status"><StatusIcon state={dockerState}/><span>{dockerText}</span></p>
          <div className="setup-actions-row">
            <button type="button" className="outline-btn" disabled={!!busy} onClick={checkDocker}>
              {busy === 'docker' && <Loader2 size={15} className="spin"/>} Проверить подключение
            </button>
            {skipButton('docker')}
          </div>
        </section>

        <section className="setup-step">
          <div className="setup-step-head"><Database size={19}/><h3>3. PostgreSQL — образ postgres:17</h3></div>
          <p className={'setup-status ' + pgState} role="status"><StatusIcon state={pgState}/><span>{pgText}</span></p>
          <p>Один образ используется и временной лабораторией, и постоянной базой с томом данных.</p>
          <div className="setup-actions-row">
            <button type="button" className="outline-btn" disabled={!!busy} onClick={checkPostgres}>
              {busy === 'postgres' && <Loader2 size={15} className="spin"/>} Проверить PostgreSQL
            </button>
            {pg === 'missing' && !skipped.includes('postgres') && (
              <button type="button" className="outline-btn" disabled={!!busy} onClick={downloadPostgres}>Загрузить образ PostgreSQL</button>
            )}
            {skipButton('postgres')}
          </div>
        </section>

        <div className="setup-actions">
          <button type="button" className="text-link" disabled={!!busy} onClick={() => finish(['docker', 'go', 'postgres'])}>Пропустить всё и открыть платформу</button>
          <button type="button" className="primary-btn" disabled={!!busy} onClick={() => finish()}>
            {busy === 'finish' ? 'Сохраняем…' : 'Завершить настройку'} <ArrowRight size={16}/>
          </button>
        </div>
        <p className="setup-note">Результаты проверок сохранятся в файл <strong>academy-setup.json</strong> рядом с базой данных в папке данных приложения и будут прочитаны при следующих запусках для автоматического подключения. Повторно открыть это окно можно в «Настройках».</p>
      </div>
    </div>
  );
}
