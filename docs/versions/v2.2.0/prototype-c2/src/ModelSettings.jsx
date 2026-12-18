import React, { useState } from "react";
import {
  Cpu,
  TerminalSquare,
  ShieldCheck,
  Blocks,
  ArrowRight,
  PlugZap,
  CheckCircle2,
  ShieldOff,
  AlertTriangle,
  FolderKanban,
  RotateCcw,
} from "lucide-react";
export const initial = {
  source: "cli",
  model: "economy",
  limit: 8192,
  timeout: 120,
  port: 11434,
  auth: "none",
  revision: 1,
};
export const defaults = { 1: "inherit", 2: "off" };
const names = { cli: "本地 Codex CLI", local: "本机兼容服务", off: "关闭生成" };
const profiles = {
  inherit: "继承全局",
  cli: "固定本地 Codex",
  off: "关闭生成",
};
const preset = { economy: "经济型", balanced: "均衡型" };
export function active(config, policies, p) {
  const policy = policies[p];
  const c =
    policy === "inherit"
      ? config
      : policy === "cli"
        ? initial
        : { source: "off" };
  if (c.source === "off") return null;
  return {
    name: names[c.source],
    model: c.source === "cli" ? preset[c.model] : c.model,
    limit: c.limit,
    timeout: c.timeout,
    rev: policy === "inherit" ? "全局 r" + c.revision : "项目预设",
    source: c.source,
    channel:
      c.source === "local"
        ? "127.0.0.1:" +
          c.port +
          " · " +
          (c.auth === "none" ? "无需凭据" : "宿主密钥库引用")
        : "CLI 托管会话",
  };
}
export function Binding({ p, config, policies, apply, settings }) {
  const [value, change] = useState(policies[p]);
  const run = active(config, { ...policies, [p]: value }, p);
  return (
    <div className="binding">
      <label>
        项目模型策略
        <select value={value} onChange={(e) => change(e.target.value)}>
          {Object.entries(profiles).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <p>
        {run
          ? run.name + " · " + run.model + " · " + run.limit + " tokens"
          : "仅保留人工操作与确定性检查"}
      </p>
      <div className="actions">
        <button className="link" onClick={settings}>
          全局模型设置
        </button>
        <button className="btn primary" onClick={() => apply(value)}>
          保存项目策略
        </button>
      </div>
    </div>
  );
}
export function Models({ config, policies, save, project }) {
  const [edit, set] = useState(config),
    [result, report] = useState(""),
    [failure, simulate] = useState(false);
  const cli = edit.source === "cli",
    off = edit.source === "off";
  const dirty = JSON.stringify(config) !== JSON.stringify(edit);
  function patch(o) {
    set({ ...edit, ...o });
    report("");
  }
  function select(source) {
    if (source !== edit.source)
      patch({
        source,
        model: source === "local" ? "local-code-small" : "economy",
        auth: "none",
      });
  }
  const valid =
    off ||
    ((cli ||
      (/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,47}$/.test(edit.model) &&
        Number.isInteger(edit.port) &&
        edit.port > 0 &&
        edit.port <= 65535)) &&
      Number.isInteger(edit.timeout) &&
      edit.timeout >= 10 &&
      edit.timeout <= 600);
  const check = () => report(!valid ? "invalid" : failure ? "offline" : "ok");
  const good = off || result === "ok";
  return (
    <div className="modelgrid">
      <section className="modelmain">
        <div className="boxtitle">
          <h3>
            <Cpu />
            LLM 配置
          </h3>
          <span className="tag blue">全局 r{config.revision}</span>
        </div>
        <p>为新任务选择生成方式。修改不会替换已有运行的配置。</p>
        <div className="sources">
          {[
            ["cli", TerminalSquare, "使用本机已配置的模型档位"],
            ["local", Blocks, "OpenAI 兼容接口 · 仅本机"],
            ["off", ShieldOff, "使用表单和确定性检查"],
          ].map(([id, Icon, text]) => (
            <button
              key={id}
              aria-pressed={edit.source === id}
              className={edit.source === id ? "selected" : ""}
              onClick={() => select(id)}
            >
              <Icon />
              <b>{names[id]}</b>
              <small>{text}</small>
            </button>
          ))}
        </div>
        {!off ? (
          <>
            <div className="fields">
              {cli ? (
                <>
                  <label>
                    Codex 配置档
                    <select
                      value={edit.model}
                      onChange={(e) => patch({ model: e.target.value })}
                    >
                      <option value="economy">经济型 · economy</option>
                      <option value="balanced">均衡型 · balanced</option>
                    </select>
                  </label>
                  <div className="readonly">
                    <span>身份来源</span>
                    <div>宿主托管的 CLI 会话</div>
                  </div>
                </>
              ) : (
                <>
                  <label>
                    服务端口
                    <input
                      type="number"
                      min="1"
                      max="65535"
                      value={edit.port || ""}
                      onChange={(e) => patch({ port: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    模型 ID
                    <input
                      value={edit.model}
                      autoComplete="off"
                      maxLength={48}
                      onChange={(e) => patch({ model: e.target.value })}
                    />
                  </label>
                  <div className="readonly">
                    <span>接口地址</span>
                    <div>http://127.0.0.1:{edit.port || "…"}/v1</div>
                  </div>
                  <label>
                    凭据引用
                    <select
                      value={edit.auth}
                      onChange={(e) => patch({ auth: e.target.value })}
                    >
                      <option value="none">无需凭据</option>
                      <option value="local">宿主密钥库 · local-llm</option>
                    </select>
                  </label>
                </>
              )}
              <label>
                输入上限
                <select
                  value={edit.limit}
                  onChange={(e) => patch({ limit: Number(e.target.value) })}
                >
                  {[4096, 8192, 16384, 32768].map((x) => (
                    <option key={x} value={x}>
                      {x} tokens
                    </option>
                  ))}
                </select>
              </label>
              <label>
                请求超时（秒）
                <input
                  type="number"
                  min={10}
                  max={600}
                  value={edit.timeout || ""}
                  onChange={(e) => patch({ timeout: Number(e.target.value) })}
                />
              </label>
            </div>
            <div className="llmnote">
              <ShieldCheck />
              <div>
                {cli
                  ? "档位是示例别名，真实模型及费用取决于本地配置。"
                  : "浏览器只显示宿主凭据引用。请勿在模型 ID 中输入密钥。"}{" "}
                不自动切换服务。
              </div>
            </div>
            <div className="testline">
              <button className="btn" onClick={check}>
                <PlugZap />
                模拟检查
              </button>
              <label>
                <input
                  type="checkbox"
                  checked={failure}
                  onChange={(e) => {
                    simulate(e.target.checked);
                    report("");
                  }}
                />
                模拟连接失败
              </label>
            </div>
            <p
              className={!valid || result === "offline" ? "red" : "green"}
              role="status"
            >
              {!valid
                ? "请检查端口、模型 ID 与 10–600 秒的超时范围。"
                : result === "offline"
                  ? "连接不可用。请检查服务或切换配置，已保存版本不受影响。"
                  : result === "ok"
                    ? "模拟检查通过 · 未发出网络请求"
                    : dirty
                      ? "保存前请先模拟检查。"
                      : ""}
            </p>
          </>
        ) : (
          <div className="llmnote">
            <AlertTriangle />
            继承此设置的项目将停止启动新的生成任务。已固定的项目配置保持不变。
          </div>
        )}
        <div className="actions">
          <button
            className="btn"
            onClick={() => {
              set(config);
              report("");
              simulate(false);
            }}
          >
            <RotateCcw />
            撤销更改
          </button>
          <button
            className="btn primary"
            disabled={!dirty || !good || !valid}
            onClick={() => {
              save({ ...edit, revision: config.revision + 1 });
              report("");
            }}
          >
            保存模型配置
          </button>
        </div>
      </section>
      <div className="modelside">
        <section>
          <h3>
            <FolderKanban />
            项目使用情况
          </h3>
          <p>当前生效的配置</p>
          {[1, 2].map((p) => {
            const run = active(config, policies, p);
            return (
              <button key={p} className="row" onClick={() => project(p)}>
                <span className="grow">
                  <b>{p === 1 ? "Atlas" : "Relay"}</b>
                  <small>{profiles[policies[p]]}</small>
                  <small>
                    {run ? run.name + " · " + run.model : "仅确定性流程"}
                  </small>
                </span>
                <ArrowRight />
              </button>
            );
          })}
        </section>
        <section>
          <h3>
            <CheckCircle2 />
            运行边界
          </h3>
          <p>
            LLM
            产出候选改动。独立验证按原始证据判断，模型无法修改验收要求或批准发布。
          </p>
          <p>DM1 补充检查排序保持关闭。</p>
        </section>
      </div>
    </div>
  );
}
