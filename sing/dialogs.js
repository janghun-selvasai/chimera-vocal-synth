import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { PageQueue } from "./pages.js";
import { isRecording, mediaInput } from "./media.js";
import { validate } from "./score.js";
const $ = (s) => document.querySelector(s);
const dialog = $("dialog");
async function api(path, body, headers) {
  const response = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers,
          body: body instanceof Blob ? body : JSON.stringify(body),
        }
      : {},
  );
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}
export function dialogs(current, replace, stop, sing) {
  const queue = new PageQueue(),
    files = [];
  let user,
    reading = false,
    returnToFile = false,
    loading = false;
  const error = (s) => ($("#error").textContent = s);
  function show(id) {
    media.stopAudio();
    for (const el of dialog.querySelectorAll(":scope > div"))
      el.hidden = el.id !== id;
    error("");
    if (!dialog.open) dialog.showModal();
  }
  const media = mediaInput({
    show,
    error,
    replace,
    stop,
    sing,
    locked: () => loading,
  });
  function controls() {
    const pending = queue.pending;
    const busy = reading || loading;
    $("#preview").hidden = queue.pages.length === 0;
    $("#pageCount").textContent =
      queue.pages.length +
      "장" +
      (reading
        ? " · 불러오는 중…"
        : pending
          ? " · 분석 대기 " + pending + "장"
          : " · 준비 완료");
    $("#file").disabled = loading;
    for (const b of $("#pages").querySelectorAll("button")) b.disabled = busy;
    $("#analyze").hidden = !queue.pages.length;
    $("#analyze").disabled = busy || !!(pending && user?.exhausted);
    if (!loading)
      $("#analyze").textContent = pending ? "악보 분석하기" : "악보 적용하기";
    $("#quota").hidden = !pending;
  }
  function render() {
    $("#pages").replaceChildren(
      ...queue.pages.map((page, i) => {
        const item = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = i + 1 + " · " + page.name;
        label.title = page.name;
        const close = document.createElement("button");
        close.type = "button";
        close.setAttribute("aria-label", i + 1 + "번째 악보 삭제");
        close.textContent = "×";
        close.onclick = () => {
          queue.remove(i);
          error("");
          render();
          (
            $("#pages").querySelectorAll("button")[
              Math.min(i, queue.pages.length - 1)
            ] || $("#file")
          ).focus();
        };
        if (page.preview) {
          const img = document.createElement("img");
          img.alt = page.name;
          img.src = page.preview;
          item.append(img);
        } else {
          const badge = document.createElement("b");
          badge.textContent = page.format;
          item.append(badge);
        }
        if (page.score) item.classList.add("done");
        item.append(label, close);
        return item;
      }),
    );
    controls();
  }
  dialog.oncancel = (e) => {
    if (loading || reading) e.preventDefault();
  };
  async function refresh() {
    user = await api("me");
    $("#account span").textContent = user.signedIn ? "내 계정" : "로그인";
    const exhausted = user.exhausted;
    const info = exhausted
      ? "이번 달 분석 사용량이 남아 있지 않습니다."
      : user.signedIn
        ? ""
        : "PDF와 이미지 분석에는 패스키 로그인이 필요합니다.";
    $("#balance").textContent = info || "패스키로 로그인되어 있습니다.";
    $("#quota").textContent = info;
    controls();
  }
  function action(id, fn) {
    $(id).onclick = async () => {
      if (loading || reading) return;
      loading = true;
      controls();
      error("");
      const btn = $(id),
        label = btn.textContent;
      btn.disabled = true;
      $("form button").disabled = true;
      if (id === "#analyze" && user?.signedIn)
        btn.textContent = "악보를 분석하는 중…";
      try {
        await fn();
      } catch (e) {
        error(
          e.name === "NotAllowedError"
            ? "패스키 인증이 취소됐거나 기기에서 사용할 수 없습니다."
            : e.message,
        );
      } finally {
        loading = false;
        btn.disabled = false;
        $("form button").disabled = false;
        if (id === "#analyze") {
          btn.textContent = label;
          await refresh().catch(() => {});
        }
        controls();
      }
    };
  }
  $("#account").onclick = () => {
    returnToFile = false;
    show(user?.signedIn ? "profile" : "auth");
  };
  $("#upload").onclick = () => {
    show("import");
    render();
    refresh().catch(() => error("서버에 연결하지 못했습니다."));
  };
  $("#help").onclick = () => show("guide");
  async function auth(kind) {
    const optionsJSON = await api("options", { kind });
    const response = await (
      kind === "register" ? startRegistration : startAuthentication
    )({ optionsJSON });
    await api("verify", { kind, challenge: optionsJSON.challenge, response });
    if (kind === "register") {
      error("등록했어요. 패스키로 로그인해 주세요.");
      $("#login").focus();
      return;
    }
    await refresh();
    if (returnToFile) show("import");
    else dialog.close();
  }
  action("#register", () => auth("register"));
  action("#login", () => auth("login"));
  action("#logout", async () => {
    await api("logout", {});
    await refresh();
    dialog.close();
  });
  async function append(batch) {
    if (loading || !batch.length) return;
    files.push(...batch);
    if (reading) return;
    show("import");
    reading = $("form button").disabled = true;
    controls();
    const errors = [];
    try {
      while (files.length) {
        const file = files.shift();
        try {
          await queue.add(file, render);
        } catch (e) {
          errors.push(file.name + " · " + e.message);
        }
      }
    } finally {
      reading = $("form button").disabled = false;
      controls();
      $("#pages").scrollTop = $("#pages").scrollHeight;
      error(errors.join(" "));
    }
  }
  $("#file").onchange = (e) => {
    const files = Array.from(e.target.files);
    e.target.value = "";
    append(files);
  };
  document.ondragover = (e) => e.preventDefault();
  document.ondrop = (e) => {
    e.preventDefault();
    if (loading) return;
    const batch = Array.from(e.dataTransfer.files);
    if (!batch.length) return;
    if (!dialog.open || !$("#import").hidden || !$("#media").hidden) {
      if (isRecording(batch[0]) && !reading) media.choose(batch[0]);
      else if (!$("#media").hidden && dialog.open)
        error("음원이나 영상 파일을 선택해 주세요.");
      else append(batch);
    }
  };
  action("#analyze", async () => {
    if (queue.pending && !user?.signedIn) {
      returnToFile = true;
      show("auth");
      return;
    }
    try {
      const score = await queue.analyze(api, (i) => {
        render();
        $("#analyze").textContent =
          i + 1 + " / " + queue.pages.length + "장 분석 중…";
      });
      replace(
        score,
        queue.pages.length === 1
          ? queue.pages[0].format?.toUpperCase() || "MY SCORE"
          : queue.pages.length + " PAGES",
      );
      dialog.close();
    } finally {
      render();
    }
  });
  $("#lyrics").onclick = () => {
    const notes = current().notes.filter((n) => n.midi);
    $("#count").textContent = notes.length + "개 음표에 맞춰 입력하세요.";
    $("textarea").value = notes.map((n) => n.lyric || "_").join("");
    show("text");
  };
  action("#apply", () => {
    const s = structuredClone(current());
    const notes = s.notes.filter((n) => n.midi);
    const raw = $("textarea")
      .value.normalize("NFC")
      .trim()
      .replace(/\s+/g, " ");
    const words = raw.match(/[가-힣] ?|[-_]/g) || [];
    if (/[^가-힣 _-]/.test(raw) || words.length !== notes.length)
      throw Error(
        "한글, - 또는 _ 가 모두 " +
          notes.length +
          "개 필요해요. 현재 " +
          words.length +
          "개입니다.",
      );
    notes.forEach((n, i) => (n.lyric = words[i] === "_" ? "" : words[i]));
    replace(validate(s));
    dialog.close();
  });
  refresh().catch(() => {});
  return {
    ...media,
    clearPages: () => {
      queue.clear();
      render();
    },
  };
}
