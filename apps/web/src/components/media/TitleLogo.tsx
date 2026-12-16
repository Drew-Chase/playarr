import {useEffect, useState} from "react";

interface TitleLogoProps {
    title: string;
    /** Logo to show instead of the title text, when one exists. */
    logoUrl: string | null;
    /** Size and weight classes for the text title. */
    textClassName: string;
    /** Height of the box both variants render in. Keep it fixed so swapping never moves content below. */
    heightClassName?: string;
}

export default function TitleLogo({title, logoUrl, textClassName, heightClassName = "h-24 md:h-32"}: TitleLogoProps) {
    const [failed, setFailed] = useState(false);
    // A new logo gets a fresh attempt to load
    useEffect(() => {
        setFailed(false);
    }, [logoUrl]);

    const showLogo = !!logoUrl && !failed;

    return (
        <div className={`${heightClassName} mb-3 flex items-end`}>
            {showLogo ? (
                <>
                    <h1 className="sr-only">{title}</h1>
                    <img
                        src={logoUrl ?? undefined}
                        alt=""
                        className="max-h-full max-w-[min(80%,32rem)] w-auto object-contain object-left-bottom"
                        onError={() => setFailed(true)}
                    />
                </>
            ) : (
                <h1 className={textClassName}>{title}</h1>
            )}
        </div>
    );
}
