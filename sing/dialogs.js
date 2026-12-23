import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { readMidi, readXml, source } from "./import.js";
import { staffHints } from "./optical.js";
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
  let hints = [],
    user,
    doc,
    image,
    preview,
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
  function clear() {
    doc?.destroy();
    doc = null;
    image = null;
    if (preview) URL.revokeObjectURL(preview);
    $("#preview").hidden = $("#analyze").hidden = true;
    $("#file").value = "";
  }
  dialog.onclose = () => {
    if (!loading) clear();
  };
  dialog.oncancel = (e) => {
    if (loading) e.preventDefault();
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
    $("#analyze").textContent = "악보 분석하기";
    $("#analyze").disabled = exhausted;
  }
  function action(id, fn) {
    $(id).onclick = async () => {
      if (loading) return;
      loading = true;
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
        if (!dialog.open) clear();
      }
    };
  }
  $("#account").onclick = () => {
    returnToFile = false;
    show(user?.signedIn ? "profile" : "auth");
  };
  $("#upload").onclick = () => {
    clear();
    show("import");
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
  async function render() {
    const canvas = document.createElement("canvas");
    $("#preview").hidden = $("#analyze").hidden = true;
    await doc.draw(+$("#page").value, canvas.getContext("2d"));
    hints = staffHints(canvas.getContext("2d"));
    image = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.93),
    );
    if (!image || image.size > 4000000)
      throw Error("더 작은 이미지를 선택해 주세요.");
    if (preview) URL.revokeObjectURL(preview);
    $("#preview img").src = preview = URL.createObjectURL(image);
    $("#preview").hidden = $("#analyze").hidden = false;
  }
  async function load(file) {
    if (loading || !file) return;
    show("import");
    clear();
    loading = true;
    $("form button").disabled = $("#file").disabled = true;
    try {
      if (file.size > 16 * 1024 * 1024)
        throw Error("16 MB 이하의 파일을 선택해 주세요.");
      if (/\.(musicxml|xml|mid|midi)$/i.test(file.name)) {
        const midi = /\.midi?$/i.test(file.name);
        replace(
          await (midi ? readMidi : readXml)(file),
          midi ? "MIDI" : "MUSICXML",
        );
        dialog.close();
        return;
      }
      doc = await source(file);
      $("#page").replaceChildren();
      for (let i = 1; i <= Math.min(1000, doc.pages); i++)
        $("#page").add(new Option(i + " / " + doc.pages, i));
      $("#pages").hidden = doc.pages === 1;
      await render();
    } catch (e) {
      error(e.message);
    } finally {
      loading = false;
      $("form button").disabled = $("#file").disabled = false;
    }
  }
  $("#page").onchange = async () => {
    if (loading) return;
    loading = $("#page").disabled = true;
    try {
      await render();
    } catch (e) {
      error(e.message);
    } finally {
      loading = $("#page").disabled = false;
    }
  };
  $("#file").onchange = (e) => load(e.target.files[0]);
  document.ondragover = (e) => e.preventDefault();
  document.ondrop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (!dialog.open || !$("#import").hidden || !$("#media").hidden) {
      if (isRecording(file)) media.choose(file);
      else if (!$("#media").hidden && dialog.open)
        error("음원이나 영상 파일을 선택해 주세요.");
      else load(file);
    }
  };
  action("#analyze", async () => {
    if (!user?.signedIn) {
      returnToFile = true;
      show("auth");
      return;
    }
    $("#file").disabled = $("#page").disabled = true;
    try {
      const score = validate(
        await api("analyze", image, { "X-Staff": JSON.stringify(hints) }),
      );
      replace(score, "MY SCORE");
      dialog.close();
    } finally {
      $("#file").disabled = $("#page").disabled = false;
    }
  });
  $("#lyrics").onclick = () => {
    const notes = current().notes.filter((n) => n.midi);
    $("#count").textContent = notes.length + "개 음표에 맞춰 입력하세요.";
    $("textarea").value = notes.map((n) => n.lyric).join("");
    show("text");
  };
  action("#apply", () => {
    const s = structuredClone(current());
    const notes = s.notes.filter((n) => n.midi);
    const raw = $("textarea")
      .value.normalize("NFC")
      .trim()
      .replace(/\s+/g, " ");
    const words = raw.match(/[가-힣] ?|-/g) || [];
    if (/[^가-힣 -]/.test(raw) || words.length !== notes.length)
      throw Error(
        "한글 또는 - 가 " +
          notes.length +
          "개 필요해요. 현재 " +
          words.length +
          "개입니다.",
      );
    notes.forEach((n, i) => (n.lyric = words[i]));
    replace(validate(s));
    dialog.close();
  });
  refresh().catch(() => {});
  return media;
}
