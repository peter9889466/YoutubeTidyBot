// Gemini API 무료 티어 호출 모듈 (Google AI Studio에서 발급받은 키 사용, 결제 등록 불필요).
// 모델은 무료 티어 한도가 가장 넉넉한 gemini-2.0-flash를 기본값으로 쓴다.
// 참고: 무료 티어는 분당 요청 수(RPM)와 하루 요청 수(RPD) 제한이 있으므로,
// background/service-worker.js에서 영상을 순차적으로 처리하며 약간의 딜레이를 둔다.

const MODEL = "gemini-2.0-flash";
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

function buildPrompt(video, categories) {
  return `다음은 유튜브 영상의 메타데이터입니다.

제목: ${video.title}
채널: ${video.channelTitle}
설명(일부): ${video.description}

아래 카테고리 목록 중 하나를 골라 분류하고, 어울리는 카테고리가 전혀 없으면
새 카테고리 이름을 제안하세요. 그리고 이 영상이 무엇에 관한 것인지 한국어로
20자 내외 한 줄 요약도 함께 만드세요.

카테고리 목록: ${categories.join(", ")}

반드시 아래 JSON 형식으로만 답하세요. 다른 텍스트는 포함하지 마세요.
{"summary": "...", "category": "...", "isNewCategory": true|false}`;
}

export async function classifyVideo(apiKey, video, categories) {
  const body = {
    contents: [
      {
        role: "user",
        parts: [{ text: buildPrompt(video, categories) }]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json"
    }
  };

  const res = await fetch(`${ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Gemini API 오류 (${res.status}): ${text}`);
  }

  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini 응답이 비어 있습니다.");

  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Gemini 응답을 JSON으로 해석하지 못했습니다: ${text}`);
  }
}
