import { Logger } from "@extension-scripts/logger/logger.class";

/**
 * Texts of the password menu shown on web pages. Content scripts run outside the Angular app and have no
 * transloco, so the few strings they need live here, keyed by the same language codes as src/assets/i18n.
 */
type OverlayText = "create" | "loading" | "noCredentials" | "noUsername" | "unknownSite";

const LANGUAGE_KEY = "currentLanguage";

const TEXTS: Record<string, Record<OverlayText, string>> = {
    ar: {
        create: "إنشاء كلمة مرور جديدة",
        loading: "جارٍ تحميل كلمات المرور...",
        noCredentials: "لا توجد بيانات دخول محفوظة",
        noUsername: "بدون اسم مستخدم",
        unknownSite: "غير معروف",
    },
    br: {
        create: "Criar nova senha",
        loading: "Carregando senhas...",
        noCredentials: "Nenhuma credencial encontrada",
        noUsername: "Sem usuário",
        unknownSite: "Desconhecido",
    },
    cn: {
        create: "创建新密码",
        loading: "正在加载密码...",
        noCredentials: "未找到凭据",
        noUsername: "无用户名",
        unknownSite: "未知",
    },
    en: {
        create: "Create new password",
        loading: "Loading passwords...",
        noCredentials: "No credentials found",
        noUsername: "No username",
        unknownSite: "Unknown",
    },
    es: {
        create: "Crear nueva contraseña",
        loading: "Cargando contraseñas...",
        noCredentials: "No se encontraron credenciales",
        noUsername: "Sin usuario",
        unknownSite: "Desconocido",
    },
    fr: {
        create: "Créer un mot de passe",
        loading: "Chargement des mots de passe...",
        noCredentials: "Aucun identifiant trouvé",
        noUsername: "Sans nom d'utilisateur",
        unknownSite: "Inconnu",
    },
    in: {
        create: "नया पासवर्ड बनाएँ",
        loading: "पासवर्ड लोड हो रहे हैं...",
        noCredentials: "कोई क्रेडेंशियल नहीं मिला",
        noUsername: "कोई उपयोगकर्ता नाम नहीं",
        unknownSite: "अज्ञात",
    },
    ja: {
        create: "新しいパスワードを作成",
        loading: "パスワードを読み込んでいます...",
        noCredentials: "認証情報が見つかりません",
        noUsername: "ユーザー名なし",
        unknownSite: "不明",
    },
    kr: {
        create: "새 비밀번호 만들기",
        loading: "비밀번호를 불러오는 중...",
        noCredentials: "저장된 로그인 정보가 없습니다",
        noUsername: "사용자 이름 없음",
        unknownSite: "알 수 없음",
    },
    ph: {
        create: "Gumawa ng bagong password",
        loading: "Nilo-load ang mga password...",
        noCredentials: "Walang nahanap na credential",
        noUsername: "Walang username",
        unknownSite: "Hindi kilala",
    },
    ru: {
        create: "Создать новый пароль",
        loading: "Загрузка паролей...",
        noCredentials: "Учётные данные не найдены",
        noUsername: "Без имени пользователя",
        unknownSite: "Неизвестно",
    },
};

let activeLanguage = "en";

function setOverlayLanguage(language: unknown): void {
    activeLanguage = typeof language === "string" && TEXTS[language] ? language : "en";
}

export function overlayText(text: OverlayText): string {
    return TEXTS[activeLanguage][text];
}

/** Reads the language selected in the extension and follows later changes without reloading the page. */
export function watchOverlayLanguage(): void {
    chrome.storage.local
        .get(LANGUAGE_KEY)
        .then((items) => setOverlayLanguage(items[LANGUAGE_KEY]))
        .catch((error) => Logger.error("Autofill menu language", error));

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[LANGUAGE_KEY]) setOverlayLanguage(changes[LANGUAGE_KEY].newValue);
    });
}
