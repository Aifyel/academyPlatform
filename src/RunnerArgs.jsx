import React from 'react';
import {parseRunnerArgs,MAX_RUNNER_ARGS_JSON_CHARS} from '../shared/runner-input.js';
export default function RunnerArgs({value,onChange,disabled,label}){
 const valid=parseRunnerArgs(value)!==null;
 return <div className="diagnostic-question"><label>Аргументы командной строки (JSON-массив строк)<textarea aria-label={label} disabled={disabled} maxLength={MAX_RUNNER_ARGS_JSON_CHARS} value={value} onChange={e=>onChange(e.target.value)}/></label><p>Например: ["serve", "--port=8080"]. До 64 аргументов, вместе до 8192 байт UTF-8; нулевой символ запрещён. Оболочка не используется, переменные и кавычки командной строки не раскрываются. Аргументы временные, не сохраняются в проект или черновик; они могут быть видны в списке процессов, Docker и выводе программы. Не передавайте секреты.</p>{!valid&&<p role="alert">Введите допустимый JSON-массив строк в пределах ограничений.</p>}</div>
}
