import {
  Models,
  Binding,
  initial,
  defaults,
  active,
} from "./ModelSettings.jsx";
import React, { useState as state, useEffect, useRef } from "react";
import {
  Tally5,
  PanelLeft,
  Workflow,
  ScanEye,
  ListTodo,
  ListChecks,
  FlaskConical,
  PackageCheck,
  Inbox,
  RotateCcw,
  FileText,
  GitBranch,
  Boxes,
  Layers,
  Play,
  Orbit,
  FileQuestion,
  FolderKanban,
  Database,
  History,
  CodeXml,
  CloudUpload,
  Settings2,
  Settings,
  ChevronRight,
  ChevronDown,
  ChevronLeft,
  ArrowRight,
  ArrowLeft,
  Plus,
  Search,
  Activity,
  Check,
  CheckCircle2,
  XCircle,
  Pause,
  LockKeyhole,
  ShieldCheck,
  BookOpen,
  FileCode2,
  Menu,
  X,
  RefreshCw,
  Package,
  Monitor,
  UserRound,
  Info,
  Sun,
  Moon,
  CircleHelp,
  ListFilter,
  MessageCircleQuestion,
  Send,
  GitCommitHorizontal,
  ArrowDown,
  Clock,
  Server,
} from "lucide-react";
const pages = [
  "工作台",
  "项目",
  "需求",
  "设计",
  "任务",
  "质量",
  "交付",
  "治理",
  "设置",
];
const nav = [
  Inbox,
  FolderKanban,
  FileText,
  Layers,
  ListTodo,
  FlaskConical,
  Package,
  ShieldCheck,
  Settings,
];
const projects = ["全部项目", "Atlas", "Relay"];
const versions = [[], ["v2.2.0", "v2.1.0"], ["v1.8.0"]];
const baseGoal = "支持订单批量导出，进程重启后可以继续。";
const tasks = [
  {
    id: 128,
    proj: 1,
    kind: "需求澄清",
    title: "确认订单导出范围",
    time: "2 分钟前",
    icon: MessageCircleQuestion,
    tone: "blue",
    desc: "重启后是否包含新增订单？",
    q: "重启后，应该导出哪些订单？",
  },
  {
    id: 125,
    proj: 1,
    kind: "设计评审",
    title: "评审公共接口抽取方案",
    time: "18 分钟前",
    icon: Layers,
    tone: "purple",
    desc: "读取和领取任务的权限不同",
    q: "是否抽取公共任务接口？",
  },
  {
    id: 87,
    proj: 2,
    kind: "发布授权",
    title: "确认 Relay 正式发布",
    time: "46 分钟前",
    icon: PackageCheck,
    tone: "orange",
    desc: "候选版本已通过独立验证",
    q: "允许 Relay 发布到生产环境？",
  },
];
const references = [
  [
    "K01",
    "长导出的快照与权限",
    "P36-EXPORT",
    "导出范围与授权是两个决定。即使恢复原快照，生成文件和交付前仍要核验当前权限。",
  ],
  [
    "K02",
    "任务队列与持久化",
    "P37R4-JOB-CASE",
    "进程重启后，内存队列不能提供恢复依据。优先查已有任务表及持久化队列。",
  ],
  [
    "K03",
    "写入与外部结果",
    "P36-EFFECT",
    "未收到外部回执，先读取现有结果，再决定是否重试。",
  ],
  [
    "K05",
    "测试判据与反例",
    "K05.ORACLE",
    "对照业务约定和独立回执。测试命令成功但没有执行用例时，结果仍然未知。",
  ],
  [
    "K02",
    "架构边界与责任",
    "DP-K02-R19-01",
    "调用者、状态归属和写入权限都属于接口边界。外观相似无法证明语义相同。",
  ],
  [
    "K03",
    "最小可行复用",
    "DP-K03-R19-01",
    "可共享参数检查，需分别保留读取与领取动作的授权和副作用。",
  ],
];
const choices = [
  ["恢复原快照", "保持首次提交时的订单范围，避免报表口径变化。"],
  ["按最新数据重建", "重新读取订单，包含中断期间的新增记录。"],
];
const stages = ["待澄清", "实现中", "复验中", "已验证"];
const hashes = ["72db81a", "c14a280", "8f29e41", "8f29e41"];
const labels = ["导出范围", "任务恢复", "重复提交", "权限撤销"];
const sampleFix = "修复 CSV 表头多出空列的问题";
const cx = (...xs) => xs.filter(Boolean).join(" ");
function Mark({ p = 1 }) {
  return (
    <i className={"projectmark m" + p}>
      {p === 0 ? (
        <Boxes size={15} />
      ) : p === 1 ? (
        <Layers size={14} />
      ) : (
        <Orbit size={15} />
      )}
    </i>
  );
}
function Project({ p, v }) {
  return (
    <span className="project">
      <Mark p={p} />
      {projects[p]} {p > 0 && <small>{v || versions[p][0]}</small>}
    </span>
  );
}
function Tag({ tone = "gray", children }) {
  return <span className={"tag " + tone}>{children}</span>;
}
function Btn({ children, primary = false, className = "", ...props }) {
  return (
    <button className={cx("btn", primary && "primary", className)} {...props}>
      {children}
    </button>
  );
}
function BoxTitle({ children, action }) {
  return (
    <div className="boxtitle">
      <h3>{children}</h3>
      {action}
    </div>
  );
}
function Row({ ico: Icon = FileText, name, sub, act, children }) {
  let T = act ? "button" : "div";
  return (
    <T className="row" onClick={act}>
      <span className="icon">
        <Icon />
      </span>
      <span className="grow">
        <b>{name}</b>
        {sub && <small>{sub}</small>}
      </span>
      {children}
      {act && <ChevronRight className="fade" />}
    </T>
  );
}
function Timeline({ steps, at }) {
  return (
    <div className="steps">
      {steps.map((s, i) => (
        <div className={cx(i < at ? "done" : i === at ? "now" : "")} key={s}>
          <i>{i < at ? <Check /> : i + 1}</i>
          <span>{s}</span>
        </div>
      ))}
    </div>
  );
}
function Modal({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    let d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      aria-label={title}
    >
      <div className="dialogBody">
        <BoxTitle
          action={
            <button aria-label="关闭" onClick={close}>
              <X />
            </button>
          }
        >
          {title}
        </BoxTitle>
        {children}
      </div>
    </dialog>
  );
}
function Popup({ label, items, select, value }) {
  const [open, set] = state(false);
  let ref = useRef();
  useEffect(() => {
    function handler(e) {
      if (!ref.current?.contains(e.target) || e.key === "Escape") set(false);
    }
    document.addEventListener("pointerdown", handler);
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("pointerdown", handler);
      document.removeEventListener("keydown", handler);
    };
  }, []);
  return (
    <div className="pop" ref={ref}>
      <button
        className="picker"
        aria-expanded={open}
        onClick={() => set(!open)}
      >
        {label}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="menu">
          {items.map((t, i) => (
            <button
              key={i}
              onClick={() => {
                set(false);
                select(i);
              }}
            >
              {t}
              {value === i && <Check />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function Empty({ title = "当前范围没有待办", desc, action }) {
  return (
    <div className="empty">
      <CheckCircle2 />
      <h3>{title}</h3>
      {desc && <p>{desc}</p>}
      {action}
    </div>
  );
}
export function App() {
  const [cfg, saveConfig] = state(initial),
    [policy, bind] = state(defaults),
    [runs, capture] = state({});
  const resolved = active(cfg, policy, 1);
  const begin = (n) => {
    if (!resolved) {
      M("disabled");
      return false;
    }
    capture((old) => ({ ...old, [n]: resolved }));
    return true;
  };

  const [page, P] = state(window.location.hash === "#models" ? 8 : 0),
    [proj, S] = state(0),
    [ver, V] = state(0),
    [item, I] = state(0),
    [choice, C] = state(0),
    [decisions, D] = state({}),
    [step, U] = state(0),
    [paused, H] = state(false),
    [tab, T] = state(0),
    [modal, M] = state(""),
    [menu, N] = state(false),
    [dark, B] = state(false),
    [toast, F] = state(""),
    [query, Q] = state(""),
    [goal, G] = state(baseGoal),
    [value, Z] = state(""),
    [kind, K] = state(0),
    [freeText, changeFreeText] = state(""),
    [fix, A] = state(0),
    [detail, J] = state(false),
    [attempt, R] = state(0),
    [defer, E] = state([]),
    [order, O] = state(false),
    [ret, L] = state(null),
    [draft, Y] = state([]),
    [fixName, setFix] = state(sampleFix),
    [focus, W] = state(0),
    [compact, setCompact] = state(false);
  const activeVer = versions[proj][ver] || "全部版本",
    atlas = proj !== 2 && ver === 0,
    relay = proj !== 1;
  const task = tasks[item],
    done = (i) => decisions[i] !== undefined;
  const can = (i) => (tasks[i].proj === 1 ? atlas : relay);
  let todo = tasks
    .map((_, i) => i)
    .filter((i) => can(i) && !done(i) && !defer.includes(i));
  if (order) todo.reverse();
  const allCount = todo.length;
  const screen = (i, t = 0) => {
    P(i);
    T(t);
    N(false);
    M("");
    J(false);
    R(0);
    L(null);
    window.scrollTo(0, 0);
  };
  const home = (i = todo[0]) => {
    screen(0);
    if (i != null) {
      I(i);
      C(0);
    }
  };
  const scope = (p, v = 0, pageNo = page) => {
    S(p);
    V(v);
    screen(pageNo);
    C(0);
    W(0);
    let i = tasks.findIndex(
      (t, k) =>
        (!p || t.proj === p) && v === 0 && !done(k) && !defer.includes(k),
    );
    I(i < 0 ? 0 : i);
  };
  function openItem(i) {
    E(defer.filter((x) => x !== i));
    if (!can(i)) {
      S(tasks[i].proj);
      V(0);
    }
    home(i);
    J(true);
  }
  const notify = (m) => {
    F(m);
  };
  const launch = (p, t = 0, f = 0) => {
    screen(p, t);
    W(f);
  };
  const jumpTask = (t = 0, f = 0) => launch(4, t, f);
  const openFrom = (p, t = 0, f = 0) => {
    const loc = {
      page,
      proj,
      ver,
      item,
      tab,
      focus,
      detail,
      choice,
      attempt,
      prior: ret,
    };
    launch(p, t, f);
    L(loc);
  };
  const back = () => {
    let r = ret;
    screen(r.page, r.tab);
    L(r.prior || null);
    S(r.proj);
    V(r.ver);
    I(done(r.item) ? (todo[0] ?? 0) : r.item);
    W(r.focus);
    R(r.attempt);
    J(r.detail && !done(r.item));
    if (r.page === 0)
      requestAnimationFrame(() =>
        document
          .getElementById("msg" + (done(r.item) ? todo[0] : r.item))
          ?.focus(),
      );
    C(done(r.item) ? 0 : r.choice);
  };
  const newGoal = () => {
    K(2);
    changeFreeText("");
    Z("");
    M("new");
  };
  const runFix = () => {
    if (!begin(1)) return;
    A(1);
    jumpTask(1, 1);
    notify("已在隔离工作区领取修复任务");
  };
  const selectGoal = (i) => {
    K(i);
    Z(i === 2 ? freeText : i === 0 ? baseGoal : sampleFix);
  };
  const create = () => {
    if (!value.trim()) return;
    if (draftOnly) {
      Y([
        {
          text: value,
          project: proj || 1,
          version: proj ? activeVer : "未排期",
        },
        ...draft,
      ]);
      screen(2);
      notify("已保存需求草稿");
      return;
    }
    if (kind === 1 && !fix && !resolved) {
      M("disabled");
      return;
    }
    S(1);
    V(0);
    if (kind === 1) {
      if (fix) {
        jumpTask(1, 1);
        return;
      }
      setFix(value);
      runFix();
      return;
    }
    G(value);
    openItem(0);
    notify("已定位 1 项需要确认的业务选择");
  };
  function decide(i) {
    if (!can(i) || done(i)) return;
    if (i === 2 && modal !== "release") {
      M("release");
      return;
    }
    if (i === 0 && !begin(0)) return;
    D({ ...decisions, [i]: choice });
    M("");
    if (i === 0) {
      U(1);
      H(false);
      openFrom(4, 1);
      notify("已记录选择，Agent 正在执行");
    }
    if (i === 1) {
      openFrom(3, 1);
      notify("设计决定已记录");
    }
    if (i === 2) {
      openFrom(6, 0, 2);
      notify("授权已记录，仅模拟演示");
    }
  }
  const later = () => {
    E([...defer, item]);
    home(todo.find((i) => i !== item));
    notify("已移至稍后处理");
  };
  const reset = () => {
    saveConfig(initial);
    bind(defaults);
    capture({});
    S(0);
    V(0);
    I(0);
    C(0);
    G(baseGoal);
    D({});
    U(0);
    H(false);
    A(0);
    E([]);
    O(false);
    W(0);
    Y([]);
    setFix(sampleFix);
    screen(0);
    F("演示已重置");
  };
  useEffect(() => {
    if (toast) {
      let x = setTimeout(() => F(""), 2700);
      return () => clearTimeout(x);
    }
  }, [toast]);
  useEffect(() => {
    if (step > 0 && step < 3 && !paused) {
      let x = setTimeout(() => U(step + 1), step === 1 ? 7800 : 7200);
      return () => clearTimeout(x);
    }
  }, [step, paused]);
  useEffect(() => {
    if (fix === 1) {
      let x = setTimeout(() => A(2), 4200);
      return () => clearTimeout(x);
    }
  }, [fix]);
  useEffect(() => {
    let fn = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        if (!modal) {
          Q("");
          M("search");
        }
      }
      if (e.key === "Escape") N(false);
      if (
        !modal &&
        page === 0 &&
        todo.length &&
        !e.target.closest("label,details") &&
        !["INPUT", "TEXTAREA"].includes(e.target.tagName)
      ) {
        if (["ArrowDown", "ArrowUp"].includes(e.key)) {
          e.preventDefault();
          let x =
            (todo.indexOf(item) +
              (e.key === "ArrowDown" ? 1 : todo.length - 1)) %
            todo.length;
          I(todo[x]);
          C(0);
          document.getElementById("msg" + todo[x])?.focus();
        }
      }
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  });
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  const selected = todo.includes(item),
    st = paused ? "已暂停" : stages[step],
    fs = ["待修复", "修复中", "已验证"][fix];
  const startSearch = () => {
    Q("");
    M("search");
  };
  const go = (i) => {
    if (i === 0) home();
    else
      launch(
        i,
        0,
        proj === 2
          ? 2
          : [4, 5, 6].includes(page) && [4, 5, 6].includes(i)
            ? focus
            : 0,
      );
  };
  const Nav = (
    <aside className={cx(menu && "show", compact && "mini")}>
      <div className="brand">
        <span>
          <Tally5 size={23} strokeWidth={2.5} />
        </span>
        <strong>Tally</strong>
        <button
          title="收起导航"
          className="collapse"
          onClick={() => {
            setCompact(!compact);
            N(false);
          }}
        >
          <PanelLeft />
        </button>
      </div>
      <nav>
        {pages.map((n, i) => {
          let Icon = nav[i];
          return (
            <React.Fragment key={i}>
              {[0, 2, 7].includes(i) && (
                <div className="navgroup">
                  {i === 0 ? "工作" : i === 2 ? "研发" : "管理"}
                </div>
              )}
              <button
                title={n}
                className={cx("navlink", i === page && "sel")}
                onClick={() => go(i)}
              >
                <Icon />
                <span>{n}</span>
                {!i && allCount > 0 && <em>{allCount}</em>}
                {i === 4 && ((step > 0 && step < 3) || fix === 1) && (
                  <i className="dot" />
                )}
              </button>
            </React.Fragment>
          );
        })}
      </nav>
      <div className="asidefoot">
        <button className="navlink" onClick={() => M("guide")} title="演示说明">
          <CircleHelp />
          <span>演示说明</span>
        </button>
        <button title="重置演示" className="navlink" onClick={() => M("reset")}>
          <RotateCcw />
          <span>重置演示</span>
        </button>
      </div>
    </aside>
  );
  const top = (
    <header>
      <button className="mob" aria-label="导航菜单" onClick={() => N(true)}>
        <Menu />
      </button>
      {page !== 8 ? (
        <>
          <Popup
            label={
              <>
                <Mark p={proj} />
                {projects[proj]}
              </>
            }
            items={projects.map((p, i) => (
              <Project key={i} p={i} />
            ))}
            value={proj}
            select={(i) => scope(i)}
          />
          <span className="slash">/</span>
          <Popup
            label={
              <>
                <GitBranch size={15} />
                {activeVer}
              </>
            }
            items={
              proj
                ? versions[proj]
                : [
                    "全部版本",
                    "Atlas · v2.2.0",
                    "Atlas · v2.1.0",
                    "Relay · v1.8.0",
                  ]
            }
            value={ver}
            select={(i) =>
              proj ? scope(proj, i) : scope([0, 1, 1, 2][i], i === 2 ? 1 : 0)
            }
          />
        </>
      ) : (
        <b>全局设置</b>
      )}
      <div className="spacer" />
      <button className="search" onClick={startSearch} aria-label="搜索">
        <Search />
        <span>搜索</span>
        <kbd>Ctrl K</kbd>
      </button>
      <button onClick={() => M("guide")} className="demo">
        <i />
        交互原型
      </button>
      <button onClick={() => M("account")} className="avatar" title="个人选项">
        林
      </button>
    </header>
  );
  const evidence = (idx = [0, 1]) => (
    <details className="evidence">
      <summary>
        <BookOpen />
        判断依据 <em>{idx.length}</em>
        <ChevronDown />
      </summary>
      {idx.map((i) => (
        <div className="reference" key={i}>
          <b>
            {references[i][0]} · {references[i][1]}
          </b>
          <p>{references[i][3]}</p>
          <code>{references[i][2]}</code>
        </div>
      ))}
    </details>
  );
  function tabs(names) {
    return (
      <div className="tabs">
        {names.map((s, i) => (
          <button
            key={s}
            className={tab === i ? "on" : ""}
            onClick={() => {
              if (page === 4 && i === 1 && ret?.monitor) {
                back();
                return;
              }
              T(i);
              R(0);
            }}
          >
            {s}
          </button>
        ))}
      </div>
    );
  }
  const options = (opts) => (
    <div className="options">
      {opts.map(([name, txt], i) => (
        <label key={name} className={cx(choice === i && "chosen")}>
          <input
            type="radio"
            name="resolution"
            checked={choice === i}
            onChange={() => C(i)}
          />
          <span>
            <b>{name}</b>
            {!i && <Tag tone="blue">推荐</Tag>}
            <small>{txt}</small>
          </span>
        </label>
      ))}
    </div>
  );
  function comparison() {
    return (
      <div className="comparison">
        {["保留独立入口", "抽取公共接口"].map((s, i) => (
          <div key={s}>
            <b>{s}</b>
            <pre>
              {i ? "accessTask(id, write)" : "readTask(id)\nclaimTask(id)"}
            </pre>
            <p>
              {i
                ? "写权限依赖调用参数，只读误写风险更高。"
                : "共享参数校验，授权与副作用各自隔离。"}
            </p>
          </div>
        ))}
      </div>
    );
  }
  const snapshot = (
    <>
      <p className="context">{goal}</p>
      <div className="scenario">
        <div className="point">
          <span>
            <Database />
            提交导出
          </span>
          <strong>
            1,248 <small>单</small>
          </strong>
          <small>10:00 · 已保存快照</small>
        </div>
        <div className="bridge">
          <span>新增 36 单</span>
          <div />
        </div>
        <div className="point">
          <span>
            <RefreshCw />
            进程重启
          </span>
          <strong>
            1,284 <small>单</small>
          </strong>
          <small>10:06 · 当前数据</small>
        </div>
      </div>
      {options(choices)}
      <div className="hint">
        <ShieldCheck />
        两种方案都会在交付前重新核验权限。
      </div>
      {evidence()}
    </>
  );
  const designPick = (
    <>
      {comparison()}
      {options([
        ["保留独立入口", "共享输入校验，分开检查读写权限。"],
        ["退回补充反例", "要求补充只读身份的越权测试。"],
      ])}
      {evidence([4, 5, 3])}
    </>
  );
  const releasePick = (
    <>
      <p className="context">
        本次仅演示对指定候选的授权，不连接真实生产环境。
      </p>
      <Row name="Relay · v1.8.0" ico={Package} sub="a7c139e · 目标 production">
        <Tag tone="green">满足资格</Tag>
      </Row>
      <Row
        name="独立验证"
        sub="12 项必检全部通过"
        ico={CheckCircle2}
        act={() => openFrom(5, 0, 2)}
      />
      <Row name="回退目标" sub="v1.7.2 · 已验证可用" ico={History} />
    </>
  );
  const detailView = selected ? (
    <div className="detail">
      <div className="detailbody">
        <button className="mob back" onClick={() => J(false)}>
          <ChevronLeft />
          待办列表
        </button>
        <div className="meta">
          <Tag tone={task.tone}>{task.kind}</Tag>
          <code>#{task.id}</code>
          <span className="sep" />
          <Project p={task.proj} />
        </div>
        <h2>{task.q}</h2>
        {[snapshot, designPick, releasePick][item]}
      </div>
      <div className="foot">
        <Btn onClick={() => later()}>稍后处理</Btn>
        <span className="spacer" />
        <Btn primary onClick={() => decide(item)}>
          {
            ["确认并继续", choice ? "退回设计" : "确认方案", "检查授权目标"][
              item
            ]
          }
          <ArrowRight />
        </Btn>
      </div>
    </div>
  ) : (
    <Empty
      title="当前待办已处理"
      desc="可前往任务查看运行状态"
      action={<Btn onClick={() => jumpTask(1)}>运行监控</Btn>}
    />
  );
  const waiting = defer.filter(can);
  const work = (
    <div className={cx("inbox", detail ? "showdetail" : "")}>
      <div className="messages">
        <BoxTitle
          action={
            <button
              aria-label="切换时间排序"
              title="切换时间排序"
              onClick={() => O(!order)}
            >
              <ListFilter />
            </button>
          }
        >
          待我处理 <em>{todo.length}</em>
        </BoxTitle>
        {todo.map((i) => {
          let t = tasks[i],
            Ic = t.icon;
          return (
            <button
              key={i}
              id={"msg" + i}
              className={cx("message", i === item && "active")}
              onClick={() => {
                I(i);
                C(0);
                J(true);
                window.scrollTo(0, 0);
              }}
            >
              <div>
                <span className={cx("kind", t.tone)}>
                  <Ic />
                  {t.kind}
                </span>
                <small>{t.time}</small>
              </div>
              <b>{t.title}</b>
              <span className="sub">{t.desc}</span>
              <div className="msgft">
                <Project p={t.proj} />
                <code>#{t.id}</code>
              </div>
            </button>
          );
        })}
        {!todo.length && <Empty />}
        {!!waiting.length && (
          <div className="defer">
            <small>稍后处理</small>
            {waiting.map((i) => (
              <Row
                key={i}
                name={tasks[i].title}
                ico={Clock}
                act={() => {
                  E(defer.filter((x) => x !== i));
                  openItem(i);
                }}
              />
            ))}
          </div>
        )}
      </div>
      {detailView}
    </div>
  );
  const scopeEmpty = (
    <Empty
      title="这个版本还没有相关记录"
      desc="可切换到 Atlas v2.2.0 查看当前演示。"
      action={<Btn onClick={() => scope(1)}>切换版本</Btn>}
    />
  );
  const fixTag = (
      <Tag tone={fix === 2 ? "green" : fix === 1 ? "blue" : "orange"}>{fs}</Tag>
    ),
    status = (
      <Tag tone={step === 3 ? "green" : paused || !step ? "orange" : "blue"}>
        {st}
      </Tag>
    );
  const relayTag = (
    <Tag tone={done(2) ? "green" : "orange"}>
      {done(2) ? "已授权 · 未执行" : "待授权"}
    </Tag>
  );
  const projView = (
    <div className="stack">
      {[1, 2]
        .filter((i) => !proj || i === proj)
        .map((i) => (
          <section key={i}>
            <BoxTitle
              action={
                <Btn onClick={() => M("config" + i)}>
                  <Settings2 />
                  项目配置
                </Btn>
              }
            >
              <Project p={i} />
            </BoxTitle>
            <p>
              {i === 1 ? "订单服务 · atlas/orders" : "消息服务 · relay/worker"}
            </p>
            {versions[i].map((s, j) => (
              <Row
                key={s}
                name={s}
                sub={j ? "历史版本" : i === 1 ? "功能开发" : "版本交付"}
                ico={GitBranch}
                act={() => scope(i, j, 4)}
              >
                <Tag>
                  {j
                    ? "已归档"
                    : tasks.filter((t, k) => t.proj === i && !done(k)).length +
                      " 项待办"}
                </Tag>
              </Row>
            ))}
          </section>
        ))}
    </div>
  );
  const draftsHere = draft.filter(
    (d) =>
      !proj ||
      (d.project === proj &&
        (d.version === activeVer || d.version === "未排期")),
  );
  const reqView = (
    <section>
      <BoxTitle>需求池</BoxTitle>
      {draftsHere.map((d, i) => (
        <Row
          key={i}
          name={d.text}
          sub={projects[d.project] + " · " + d.version}
        >
          <Tag>草稿</Tag>
        </Row>
      ))}
      {atlas && (
        <>
          <Row
            name={goal}
            ico={MessageCircleQuestion}
            sub="Atlas · v2.2.0 · #128"
            act={() => (step ? openFrom(4, 1) : openItem(0))}
          >
            {status}
          </Row>
          <Row
            name={fixName}
            ico={FileQuestion}
            sub="Atlas · v2.2.0 · #131"
            act={() => (fix ? openFrom(4, 1, 1) : M("fix"))}
          >
            {fixTag}
          </Row>
        </>
      )}
      {relay && (
        <Row
          name="消息重试与超时策略"
          sub="Relay · v1.8.0 · #87"
          act={() => openFrom(6, 0, 2)}
        >
          <Tag tone="green">已验证</Tag>
        </Row>
      )}
      {!atlas && !relay && draftsHere.length === 0 && scopeEmpty}
    </section>
  );
  const designView = atlas ? (
    <section>
      {tabs(["订单导出", "任务接口"])}
      {tab === 0 ? (
        <>
          <BoxTitle action={status}>恢复中断的导出任务</BoxTitle>
          <p>{goal}</p>
          <Timeline
            steps={["核对行为", "范围决定", "独立验收"]}
            at={step === 3 ? 3 : step ? 2 : 1}
          />
          <Row
            name={step ? choices[decisions[0]][0] : "待确认导出范围"}
            sub="当前用户的订单权限在生成与交付时复核。"
            ico={Database}
            act={() => (step ? openFrom(4, 1) : openItem(0))}
          />
          <Row
            name="复用现有持久队列"
            sub="以导出任务 ID 查找已有结果，避免中断后重复生成。"
            ico={Layers}
          />
          {evidence([0, 1, 2, 3])}
        </>
      ) : (
        <>
          <BoxTitle
            action={
              <Tag>
                {!done(1) ? "待评审" : decisions[1] ? "已退回" : "已确认"}
              </Tag>
            }
          >
            任务接口抽取
          </BoxTitle>
          {comparison()}
          {evidence([4, 5, 3])}
          {!done(1) ? (
            <Btn primary onClick={() => openItem(1)}>
              前往评审
              <ArrowRight />
            </Btn>
          ) : (
            <p>
              {decisions[1]
                ? "等待补充只读身份反例。"
                : "已保留独立入口，共享参数校验。"}
            </p>
          )}
        </>
      )}
    </section>
  ) : relay ? (
    <section>
      <BoxTitle>消息重试策略</BoxTitle>
      <p>对可重试的发送错误限制重试次数，按消息标识去重。</p>
      <Row name="查看候选制品" act={() => openFrom(6, 0, 2)} />
    </section>
  ) : (
    scopeEmpty
  );
  const queue = (
    <div className="queue" data-choice={proj === 2 ? 2 : focus}>
      {atlas && (
        <>
          <Row
            name="断点续传与去重"
            sub="Atlas · #128"
            ico={Workflow}
            act={() => {
              W(0);
              R(0);
            }}
          >
            {status}
          </Row>
          <Row
            name="CSV 表头修复"
            sub="Atlas · #131"
            ico={FileCode2}
            act={() => {
              W(1);
              R(0);
            }}
          >
            {fixTag}
          </Row>
        </>
      )}
      {relay && (
        <Row
          name="发布准备"
          sub="Relay · #87"
          ico={PackageCheck}
          act={() => {
            W(2);
            R(0);
          }}
        >
          {relayTag}
        </Row>
      )}
    </div>
  );
  const which = relay && (!atlas || focus === 2) ? 2 : focus === 1 ? 1 : 0;
  const orig = which === 0,
    bug = which === 1;
  const taskNames = ["订单导出 · 中断恢复", fixName, "消息重试与超时策略"];
  const received = orig ? step === 3 : bug ? fix === 2 : true;
  const taskTag = [status, fixTag, relayTag][which];
  const sha = [hashes[step], fix === 2 ? "59f583a" : "c6119be", "a7c139e"][
    which
  ];
  const taskNo = [128, 131, 87][which];
  const target = which === 2 ? 2 : 1;
  const heading = (
    <>
      <div className="meta">
        <Project p={target} />
        <code>#{taskNo}</code>
        <span className="spacer" />
        {taskTag}
      </div>
      <h2>{taskNames[which]}</h2>
    </>
  );
  const runControls = (
    <div className="actions">
      {orig ? (
        step === 0 ? (
          <Btn primary onClick={() => openItem(0)}>
            确认范围
            <ArrowRight />
          </Btn>
        ) : step === 3 ? (
          <Btn primary onClick={() => launch(5)}>
            核对验证结果
            <ArrowRight />
          </Btn>
        ) : (
          <>
            <Btn onClick={() => H(!paused)}>
              {paused ? <Play /> : <Pause />}
              {paused ? "恢复" : "暂停"}
            </Btn>
            <Btn primary disabled={paused} onClick={() => U(step + 1)}>
              {step === 1 ? "查看首次验证" : "查看复验结果"}
              <ArrowRight />
            </Btn>
          </>
        )
      ) : bug ? (
        fix === 0 ? (
          <Btn primary onClick={() => M("fix")}>
            开始修复
          </Btn>
        ) : fix === 2 ? (
          <Btn primary onClick={() => launch(5, 0, 1)}>
            查看复验结果
          </Btn>
        ) : (
          <Tag tone="blue">正在修复</Tag>
        )
      ) : (
        <Btn onClick={() => launch(6, 0, 2)}>
          查看交付
          <ArrowRight />
        </Btn>
      )}
    </div>
  );
  const firstFail = orig && step >= 2;
  const count = decisions[0] === 1 ? "1,284" : "1,248";
  const history = (
    <div className="records">
      {tab === 3 && runs[which] && (
        <p className="runconfig">
          启动配置 · {runs[which].name} · {runs[which].model} ·{" "}
          {runs[which].rev} · {runs[which].limit} tokens · {runs[which].timeout}
          s · {runs[which].channel}
        </p>
      )}
      {orig ? (
        <>
          {step === 3 && (
            <Row
              ico={CheckCircle2}
              name="第 2 次 · 独立复验通过"
              sub={"8f29e41 · 4 / 4 通过 · " + count + " 单"}
              act={() => launch(5)}
            />
          )}
          {firstFail && (
            <Row
              ico={XCircle}
              name="第 1 次 · 重复提交失败"
              sub="c14a280 · 同一任务生成了两份文件"
              act={() => {
                launch(5);
                R(1);
              }}
            >
              <Tag tone="red">3 / 4</Tag>
            </Row>
          )}
          {step > 0 ? (
            <>
              <Row
                ico={GitCommitHorizontal}
                name="生成候选改动"
                sub="src/export/worker.ts · 实现队列恢复"
              />
              <Row
                ico={CheckCircle2}
                name={choices[decisions[0]][0]}
                sub="需求决定已记录 · Atlas #128"
              />
            </>
          ) : (
            <Row name="等待业务范围确认" sub="尚未开始写入" />
          )}
        </>
      ) : bug ? (
        <>
          <Row
            name={fix === 2 ? "已修复分隔符拼接" : "CSV 表头包含多余分隔符"}
            sub={fix === 2 ? "59f583a · 2 / 2 通过" : "重复触发空列"}
            ico={FileCode2}
          />
          {fix > 0 && (
            <Row
              name="已在授权范围本地领取"
              sub="无需手工创建 Issue · 仅限 CSV 序列化模块"
            />
          )}
        </>
      ) : (
        <Row
          ico={CheckCircle2}
          name="安装版验证通过"
          sub="a7c139e · 12 / 12 通过"
        />
      )}
    </div>
  );
  const progress = orig
    ? step === 0
      ? 1
      : step === 1
        ? 2
        : step === 2
          ? 3
          : 5
    : received
      ? 5
      : fix
        ? 2
        : 1;
  const runtime = (
    <>
      <div className="runhead">
        {heading}
        <p>
          {orig
            ? goal
            : bug
              ? "已有失败用例，执行范围限于 CSV 序列化模块。"
              : "准备部署已验证的候选制品。"}
        </p>
      </div>
      <Timeline
        steps={["分析", "方案", "实现", "验证", "完成"]}
        at={progress}
      />
      <div className="band">
        <Activity />
        <div className="grow">
          <b>
            {orig
              ? [
                  "等待确认导出范围",
                  paused ? "运行已暂停" : "正在修改导出任务处理器",
                  paused ? "复验已暂停" : "检测到重复文件，自动修复中",
                  "候选已通过独立验证",
                ][step]
              : bug
                ? fs
                : "构建与验证完成"}
          </b>
          <small>Local Agent · {sha} · 隔离工作区</small>
          {runs[which] && (
            <small className="runconfig">
              启动配置 · {runs[which].name} · {runs[which].model} ·{" "}
              {runs[which].rev} · {runs[which].limit} tokens ·{" "}
              {runs[which].timeout}s · {runs[which].channel}
            </small>
          )}
        </div>
        {runControls}
      </div>
      <BoxTitle
        action={
          <button className="link" onClick={() => T(3)}>
            全部记录
            <ChevronRight />
          </button>
        }
      >
        执行记录
      </BoxTitle>
      {history}
    </>
  );
  const dag = (
    <>
      {heading}
      <p>按任务依赖查看进度。两个验证分支都结束后，才能完成验收。</p>
      <div className="dag">
        <div>
          <span className="node">
            <CheckCircle2 />
            行为判据
          </span>
        </div>
        <ArrowDown />
        <div>
          <button className="node" onClick={() => T(1)}>
            <CodeXml />
            {bug ? "修复拼接" : orig ? "实现恢复" : "构建制品"}
          </button>
        </div>
        <ArrowDown />
        <div className="nodes">
          <button className="node" onClick={() => launch(5, 0, which)}>
            <FlaskConical />
            行为回归
          </button>
          <button className="node" onClick={() => launch(5, 0, which)}>
            <ScanEye />
            独立审查
          </button>
        </div>
        <ArrowDown />
        <div>
          <span className="node">
            {received ? <CheckCircle2 /> : <Clock />}验收
            {received ? "通过" : "待完成"}
          </span>
        </div>
      </div>
      {runControls}
    </>
  );
  const taskView =
    !atlas && !relay ? (
      scopeEmpty
    ) : (
      <section>
        {tabs(["任务列表", "运行监控", "Task DAG", "执行记录"])}
        {tab === 0 ? (
          <>
            <BoxTitle>当前任务</BoxTitle>
            {atlas && (
              <>
                <Row
                  name={taskNames[0]}
                  ico={Workflow}
                  sub="Atlas · v2.2.0 · #128"
                  act={() => jumpTask(1)}
                >
                  {status}
                </Row>
                <Row
                  name={fixName}
                  sub="Atlas · v2.2.0 · #131"
                  act={() => jumpTask(1, 1)}
                >
                  {fixTag}
                </Row>
              </>
            )}
            {relay && (
              <Row
                name={taskNames[2]}
                sub="Relay · v1.8.0 · #87"
                act={() => jumpTask(1, 2)}
              >
                {relayTag}
              </Row>
            )}
          </>
        ) : (
          <div className="gridrun">
            {queue}
            <div className="runcontent">
              {tab === 1 ? (
                runtime
              ) : tab === 2 && !proj ? (
                <Empty
                  title="选择项目与版本后查看依赖"
                  action={
                    <Btn
                      onClick={() => {
                        const origin = {
                          page: 4,
                          proj: 0,
                          ver: 0,
                          tab: 1,
                          item,
                          focus: which,
                          attempt: 0,
                          detail: false,
                          choice: 0,
                          monitor: true,
                          prior: ret,
                        };
                        scope(target, 0, 4);
                        L(origin);
                        T(2);
                        W(which);
                      }}
                    >
                      查看 {projects[target]} · {versions[target][0]}
                    </Btn>
                  }
                />
              ) : tab === 2 ? (
                dag
              ) : (
                <>
                  {heading}
                  {history}
                  {runControls}
                </>
              )}
            </div>
          </div>
        )}
      </section>
    );
  const first = attempt === 1 || step === 2;
  const checks = orig
    ? [
        ["导出范围", count + " 单，符合已确认口径"],
        ["中断恢复", "重启后恢复同一任务"],
        [
          "重复提交",
          first ? "同一任务生成两份文件，预期一份" : "同一任务仅生成一份文件",
        ],
        ["权限撤销", "已撤权账号无法下载"],
      ]
    : bug
      ? [
          ["表头列数", "导出列数与字段定义一致"],
          ["空值回归", "空值顺序保持不变"],
        ]
      : [
          ["重试上限", "4 项通过"],
          ["幂等检查", "4 项通过"],
          ["安装与回退", "4 项通过"],
        ];
  const qual = (
    <>
      {heading}
      {(orig && step < 2) || (bug && fix < 2) ? (
        <>
          <p>
            {bug
              ? "已复现表头空列缺陷，尚未取得修复后回执。"
              : "尚未取得独立验证回执。"}
          </p>
          {runControls}
        </>
      ) : (
        <>
          {orig && (
            <div className="tries">
              {step === 3 && (
                <button className={!attempt ? "on" : ""} onClick={() => R(0)}>
                  第 2 次 · 8f29e41
                </button>
              )}
              <button className={first ? "on" : ""} onClick={() => R(1)}>
                第 1 次 · c14a280
              </button>
            </div>
          )}
          <div className={cx("notice", orig && first ? "warn" : "ok")}>
            {orig && first ? <XCircle /> : <CheckCircle2 />}
            <div>
              <b>
                {orig
                  ? first
                    ? "3 / 4 通过 · 未通过验收"
                    : "4 / 4 通过 · 复验完成"
                  : bug
                    ? "2 / 2 通过 · 修复完成"
                    : "12 / 12 通过 · 质量合格"}
              </b>
              <small>
                独立验证 · {orig && first ? "c14a280" : sha} ·{" "}
                {orig && first
                  ? "运行 #417"
                  : bug
                    ? "运行 #419"
                    : orig
                      ? "运行 #418"
                      : "运行 #292"}
              </small>
            </div>
          </div>
          {checks.map(([s, t], i) => {
            let fail = orig && first && i === 2;
            return (
              <Row key={i} ico={fail ? XCircle : CheckCircle2} name={s} sub={t}>
                <Tag tone={fail ? "red" : "green"}>
                  {fail ? "失败" : "通过"}
                </Tag>
              </Row>
            );
          })}
          {orig && (
            <details className="evidence">
              <summary>
                <CodeXml />
                候选差异
                <ChevronDown />
              </summary>
              <pre>
                src/export/worker.ts
                {first
                  ? "\n+ resume(job.id)"
                  : "\n- publish(file)\n+ publishOnce(job.id, file)"}
              </pre>
              <p>
                {first
                  ? "原任务状态未完成写回，重试时产生重复文件。"
                  : "按原任务标识提交结果，重试时复用已有文件。"}
              </p>
            </details>
          )}
          {evidence([3])}
          <div className="actions">
            <Btn onClick={() => jumpTask(3, which)}>执行记录</Btn>
            {orig && first ? (
              <Btn primary onClick={() => (step === 3 ? R(0) : jumpTask(1))}>
                {step === 3 ? "查看最新复验" : "查看修复进度"}
              </Btn>
            ) : (
              <Btn primary onClick={() => launch(6, 0, which)}>
                查看交付资格
                <ArrowRight />
              </Btn>
            )}
          </div>
        </>
      )}
    </>
  );
  const delivery = (
    <>
      {heading}
      {(orig && !step) || (bug && fix < 2) ? (
        <Row
          name="候选尚未生成"
          sub={"当前基线 · " + sha}
          ico={GitCommitHorizontal}
        />
      ) : (
        <Row name="候选提交" sub={sha} ico={GitCommitHorizontal} />
      )}
      <Row
        name="质量验证"
        sub={received ? "已取得独立回执" : "验收尚未通过"}
        ico={FlaskConical}
        act={() => openFrom(5, 0, which)}
      >
        <Tag tone={received ? "green" : "orange"}>
          {received ? "通过" : "待验证"}
        </Tag>
      </Row>
      <Row
        name="制品与版本资格"
        ico={PackageCheck}
        sub={
          target === 2
            ? "relay-1.8.0 · 安装及回退验证通过"
            : "尚无发布请求，未执行制品核验"
        }
      />
      <Row
        name="发布授权"
        ico={LockKeyhole}
        sub={
          target === 2 && done(2)
            ? "仅适用于 Relay v1.8.0 · a7c139e · production"
            : "未取得发布许可"
        }
      />
      <Row name="发布结果" ico={CloudUpload}>
        <Tag>未发布</Tag>
      </Row>
      <div className="actions">
        {target === 2 && !done(2) ? (
          <Btn primary onClick={() => openItem(2)}>
            核对发布授权
            <ArrowRight />
          </Btn>
        ) : (
          <Btn disabled>
            <LockKeyhole />
            {target === 2 ? "演示不执行真实发布" : "未请求发布"}
          </Btn>
        )}
      </div>
    </>
  );
  const chooser = (body) =>
    atlas || relay ? (
      <section>
        <div className="gridrun">
          {queue}
          <div className="runcontent">{body}</div>
        </div>
      </section>
    ) : (
      scopeEmpty
    );
  const gov = (
    <section>
      {tabs(["知识依据", "工作流", "模型与规则", "经验"])}
      {tab === 0 ? (
        <>
          <BoxTitle>当前场景引用</BoxTitle>
          {references.map(([k, n, key, txt], i) => (
            <details key={key} className="evidence">
              <summary>
                <BookOpen />
                {k} · {n}
                <ChevronDown />
              </summary>
              <p>{txt}</p>
              <code>{key}</code>
              <p>参考建议 · 需查证项目事实</p>
            </details>
          ))}
        </>
      ) : tab === 1 ? (
        <>
          <BoxTitle>工程方法</BoxTitle>
          {[
            "需求澄清与验收判据",
            "架构对照与最小抽象",
            "缺陷复现与根因定位",
            "任务分解、交接与独立审查",
            "反例选择、验证与复验",
            "集成、迁移、交付与运行反馈",
          ].map((n, i) => (
            <Row
              key={i}
              ico={Workflow}
              name={n}
              sub={
                ["W01–03", "W04–07", "W08–09", "W10–13", "W14–16", "W17–20"][i]
              }
            />
          ))}
        </>
      ) : tab === 2 ? (
        <>
          <Row
            name="DM0 · 确定性核对"
            sub="检查必检是否齐备，证据是否匹配候选。"
            ico={ShieldCheck}
          >
            <Tag>演示</Tag>
          </Row>
          <Row
            name="DM1 · 补充检查排序"
            sub="未启用，保留全部必检与默认顺序。"
            ico={ListChecks}
          >
            <Tag>关闭</Tag>
          </Row>
        </>
      ) : firstFail && atlas ? (
        <Row
          name="中断恢复可能重复发布结果"
          sub="来源 Atlas #128 · 未采纳为通用规则"
          act={() => launch(4, 3)}
        />
      ) : (
        <Empty title="暂无待复核经验" />
      )}
    </section>
  );
  const settings = (
    <>
      <Models
        key={cfg.revision}
        config={cfg}
        policies={policy}
        save={(c) => {
          saveConfig(c);
          notify("已保存，仅对后续新任务生效");
        }}
        project={(p) => M("config" + p)}
      />
      <section>
        <BoxTitle>显示与演示</BoxTitle>
        <Row
          ico={dark ? Moon : Sun}
          name="外观"
          sub={dark ? "深色模式" : "浅色模式"}
        >
          <Btn onClick={() => B(!dark)}>切换外观</Btn>
        </Row>
        <Row ico={PanelLeft} name="侧栏" sub="桌面端折叠菜单">
          <Btn onClick={() => setCompact(!compact)}>
            {compact ? "展开" : "折叠"}
          </Btn>
        </Row>
        <Row ico={Monitor} name="本机执行器" sub="模拟运行，无真实仓库连接">
          <Tag>演示</Tag>
        </Row>
        <Row ico={RotateCcw} name="重新体验" sub="清空浏览器内的本次演示记录">
          <Btn onClick={() => M("reset")}>重置演示</Btn>
        </Row>
      </section>
    </>
  );
  const searchResults = [
    ["LLM 配置 · 模型与连接", () => go(8)],
    ...pages.map((s, i) => [s, () => go(i)]),
    ...tasks
      .map((t, i) => [
        t.title + " · " + projects[t.proj] + " #" + t.id,
        () =>
          done(i)
            ? i === 2
              ? launch(6, 0, 2)
              : i === 1
                ? launch(3, 1)
                : jumpTask(1)
            : openItem(i),
      ])
      .filter((_, i) => can(i)),
    ...(atlas ? [[fixName, () => jumpTask(1, 1)]] : []),
  ].filter(([s]) => s.toLowerCase().includes(query.toLowerCase()));
  const modalTitle = {
    new: "新需求",
    fix: "修复 CSV 表头",
    guide: "体验 Tally",
    release: "确认模拟授权",
    account: "个人选项",
    reset: "重置演示",
    disabled: "未启用生成模型",
    config1: "Atlas · 项目配置",
    config2: "Relay · 项目配置",
    search: "搜索页面与工作项",
  };
  const close = () => M("");
  const draftOnly = kind === 2 || !atlas || (kind === 0 && step > 0);
  const modalBody =
    modal === "new" ? (
      <>
        <p>描述你要实现的结果，或选择一个演示场景。</p>
        <div className="tries">
          {["订单导出", "缺陷修复", "自由草稿"].map((v, i) => (
            <button
              key={i}
              className={kind === i ? "on" : ""}
              onClick={() => selectGoal(i)}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="hint">
          <Mark p={proj || 1} />
          {projects[proj || 1]} ·{" "}
          {draftOnly && !proj ? "未排期" : proj ? activeVer : "v2.2.0"}
        </div>
        <textarea
          aria-label="需求内容"
          autoFocus
          placeholder="希望这个项目实现什么？"
          rows={4}
          value={value}
          onChange={(e) => {
            let v = e.target.value;
            Z(v);
            if (v !== baseGoal && v !== sampleFix) changeFreeText(v);
            K(v === baseGoal ? 0 : v === sampleFix ? 1 : 2);
          }}
        />
        <div className="hint">
          <Info />
          {draftOnly
            ? "自定义内容仅保存在本次演示的需求池。"
            : kind === 1
              ? "Atlas · 已允许本地领取，无需手工建单。"
              : "Atlas · 订单导出示例将进入范围确认。"}
        </div>
        <div className="actions">
          <Btn onClick={close}>取消</Btn>
          <Btn primary disabled={!value.trim()} onClick={create}>
            {draftOnly
              ? "保存草稿"
              : kind
                ? fix
                  ? "查看已有任务"
                  : "开始修复"
                : "提交需求"}
            <Send />
          </Btn>
        </div>
      </>
    ) : modal === "search" ? (
      <>
        <input
          className="input"
          placeholder="输入页面、任务或编号"
          value={query}
          onChange={(e) => Q(e.target.value)}
          autoFocus
        />
        {searchResults.map(([s, act], i) => (
          <Row key={i} name={s} ico={Search} act={act} />
        ))}
        {!searchResults.length && <p>没有匹配结果</p>}
      </>
    ) : modal === "guide" ? (
      <>
        <p>交互原型使用模拟数据。所有改动仅在当前页面生效，刷新后重置。</p>
        <Row
          ico={Database}
          name="确认订单范围"
          sub="观察首次验证失败、自动修复和复验。"
          act={() => {
            scope(1, 0, 0);
            step ? jumpTask(1) : openItem(0);
          }}
        />
        <Row
          ico={FileCode2}
          name="直接修复 CSV 表头"
          sub="从已知失败开始，查看无需审批的修复过程。"
          act={() => {
            scope(1, 0, 4);
            fix ? jumpTask(1, 1) : M("fix");
          }}
        />
        <Row
          ico={Package}
          name="检查发布授权"
          sub="查看 Relay 的版本资格与独立授权。"
          act={() => {
            scope(2, 0, 6);
            done(2) ? launch(6, 0, 2) : openItem(2);
          }}
        />
      </>
    ) : modal === "fix" ? (
      <>
        <p>
          已复现 CSV 表头末尾多一个分隔符。Atlas
          允许本地领取，修复范围限于序列化模块。
        </p>
        <div className="actions">
          <Btn onClick={close}>取消</Btn>
          <Btn primary onClick={runFix}>
            开始修复
          </Btn>
        </div>
      </>
    ) : modal === "reset" ? (
      <>
        <p>将清除本次演示中的选择、草稿与模拟执行记录。</p>
        <div className="actions">
          <Btn onClick={close}>取消</Btn>
          <Btn onClick={reset} primary>
            确认重置
          </Btn>
        </div>
      </>
    ) : modal === "release" ? (
      <>
        <p>Relay · v1.8.0 · a7c139e</p>
        <p>目标 production。仅记录本次演示决定，不会连接或发布至真实环境。</p>
        <div className="actions">
          <Btn onClick={close}>取消</Btn>
          <Btn primary onClick={() => decide(2)}>
            确认模拟授权
          </Btn>
        </div>
      </>
    ) : modal === "account" ? (
      <>
        <Row name="林一 · 项目负责人" sub="演示账号" ico={UserRound} />
        <Row name="切换外观" act={() => B(!dark)} ico={Sun} />
        <Row name="设置" ico={Settings} act={() => go(8)} />
      </>
    ) : modal === "disabled" ? (
      <>
        <p>
          Atlas
          当前关闭生成。你仍能检查已有行为、证据和设计。恢复配置后请重新确认，系统不会自行重试。
        </p>
        <div className="actions">
          <Btn onClick={close}>返回</Btn>
          <Btn onClick={() => M("config1")}>检查项目策略</Btn>
          <Btn primary onClick={() => openFrom(8)}>
            前往模型设置
          </Btn>
        </div>
      </>
    ) : modal.startsWith("config") ? (
      <>
        <Row
          name="仓库"
          sub={modal === "config1" ? "atlas/orders" : "relay/worker"}
          ico={GitBranch}
        />
        <Row
          name="领取政策"
          sub={
            modal === "config1" ? "授权范围内允许本地领取" : "需要原生任务记录"
          }
          ico={ShieldCheck}
        />
        <Row
          name="执行环境"
          sub="Local Agent · 隔离工作区（模拟）"
          ico={Server}
        />
        <Binding
          p={modal === "config1" ? 1 : 2}
          config={cfg}
          policies={policy}
          apply={(v) => {
            bind({ ...policy, [modal === "config1" ? 1 : 2]: v });
            close();
            notify("项目策略已更新，新任务生效");
          }}
          settings={() => (page === 8 ? close() : openFrom(8))}
        />
      </>
    ) : null;
  return (
    <div className={cx("app", compact && "compact")}>
      {menu && (
        <button
          className="shade"
          onClick={() => N(false)}
          aria-label="关闭导航"
        />
      )}
      {Nav}
      <div className="main">
        {top}
        <main>
          {ret && (
            <button className="back" onClick={back}>
              <ArrowLeft />
              返回{ret.monitor ? "全部项目监控" : pages[ret.page]}
            </button>
          )}
          <div className="title">
            <h1>{pages[page]}</h1>
            <span className="spacer" />
            {page === 0 && (
              <Btn className="mon" onClick={() => openFrom(4, 1)}>
                <Activity />
                运行监控
              </Btn>
            )}
            {(page === 0 || page === 2) && (
              <Btn primary onClick={newGoal}>
                <Plus />
                新需求
              </Btn>
            )}
            {page === 4 && (
              <Btn onClick={() => M("guide")}>
                <Play />
                演示场景
              </Btn>
            )}
          </div>
          {
            [
              work,
              projView,
              reqView,
              designView,
              taskView,
              chooser(qual),
              chooser(delivery),
              gov,
              settings,
            ][page]
          }
        </main>
      </div>
      {modal && (
        <Modal key={modal} title={modalTitle[modal]} close={close}>
          {modalBody}
        </Modal>
      )}
      {toast && (
        <div role="status" className="toast">
          <CheckCircle2 />
          {toast}
        </div>
      )}
    </div>
  );
}
