import { normalizeText, type Lang } from '@chordear/core';

/**
 * Well-known songs for "Surprise me". Each is checked in the background (synced lyrics + chords) before it is offered;
 * songs that don't pass are dropped, so a wrong spelling only costs one check. `*` = already checked (2026-12-05).
 * One song per line: `title|artist`. Bump SEED_VERSION when adding songs so the next run imports them.
 */
export const SEED_VERSION = 1;

const HEBREW = `
*אהבת נעוריי|אריק איינשטיין
*לו יהי|נעמי שמר
*על כל אלה|נעמי שמר
*אני ואתה|אריק איינשטיין
*סע לאט|אריק איינשטיין
*יושב על הגדר|אריק איינשטיין
*שיר לשלום|להקת הנח"ל
*אין לי ארץ אחרת|גלי עטרי
*ירח|שלמה ארצי
*עוף גוזל|אריק איינשטיין
*כשאלוהים אמר בפעם הראשונה|מתי כספי
ירושלים של זהב|נעמי שמר
חורשת האקליפטוס|נעמי שמר
אנשים טובים|נעמי שמר
שירת העשבים|נעמי שמר
מחר|נעמי שמר
סוכה במרום|נעמי שמר
את הגשם|נעמי שמר
לילה טוב|נעמי שמר
עטור מצחך|אריק איינשטיין
יש בי אהבה|אריק איינשטיין
גיטרה וכינור|אריק איינשטיין
פגישה לאין קץ|אריק איינשטיין
אוהב להיות בבית|אריק איינשטיין
אני ואתה נשנה את העולם|אריק איינשטיין
ואולי|אריק איינשטיין
בית עם עץ|אריק איינשטיין
שביר|אריק איינשטיין
לאן שתלכי|אריק איינשטיין
יחד|אריק איינשטיין
ילדים של החיים|אריק איינשטיין
אגדת דשא|אריק איינשטיין
עיניים גדולות|אריק איינשטיין
תתארו לכם|שלמה ארצי
זה מה שנשאר|שלמה ארצי
היא לא יודעת מה עובר עליי|שלמה ארצי
תרצה|שלמה ארצי
גבר הולך לאיבוד|שלמה ארצי
אהבתיה|שלמה ארצי
כמו צמח בר|שלמה ארצי
ערב בלי ירח|שלמה ארצי
האהבה הישנה|שלמה ארצי
אבסורד|שלמה ארצי
מונה מונה|שלמה ארצי
יום הולדת|שלמה ארצי
שיר חייל|שלמה ארצי
רוני|גידי גוב
שיר אהבה בדואי|יגאל בשן
הפרח בגני|זוהר ארגוב
אל תשליכני לעת זקנה|זוהר ארגוב
עכשיו מעונן|אביב גפן
אור הירח|אביב גפן
לבכות לך|אביב גפן
אני רוצה|אביב גפן
מכה אפורה|שלום חנוך
אם תלך|שלום חנוך
לא עוצר באדום|שלום חנוך
מה שיותר עמוק יותר כחול|שלום חנוך
רכבת לילה לקהיר|משינה
היא לא דומה|משינה
בגלגול הזה|משינה
שלג על עירי|משינה
ימי התום|משינה
בואי|עידן רייכל
ממעמקים|עידן רייכל
מילים יפות מאלה|עידן רייכל
שובי לביתי|עידן רייכל
סוף עונת התפוזים|אהוד בנאי
אביא לך|אהוד בנאי
עיר מקלט|אהוד בנאי
מאה שערים|אהוד בנאי
לילה לילה|חוה אלברשטיין
אילנות|חוה אלברשטיין
חד גדיא|חוה אלברשטיין
לונדון|חוה אלברשטיין
תל אביב|עומר אדם
שני משוגעים|עומר אדם
מה שעובר עלייך|עומר אדם
סיבובים|עומר אדם
תמיד אוהב אותך|הראל סקעת
סתיו|הראל סקעת
פרפר לילה|הראל סקעת
שלום לך ארץ נהדרת|יורם גאון
הבית של פיסטוק|יורם גאון
עוד יהיה טוב|יהודה פוליקר
יש לי אותך|יהודה פוליקר
אפר ואבק|יהודה פוליקר
רקוויאם לחייל אוסטרלי|יהודה פוליקר
ההר הירוק תמיד|אריק לביא
מישהו פעם|גידי גוב
אחרי עשרים שנה|גידי גוב
יש בי עוד כוח|גידי גוב
חצי ממני|גידי גוב
הנה זה בא|גידי גוב
כמה טוב שבאת הביתה|חוה אלברשטיין
שיר לערב חג|כוורת
נתתי לה חיי|כוורת
יו יה|כוורת
פוגי בפיתה|כוורת
שיר השכונה|כוורת
מזל עקרב|כוורת
סיפור פשוט|כוורת
יום שישי|כוורת
נח|כוורת
הכניסיני תחת כנפך|אריק איינשטיין
כל הנחלים|אריק איינשטיין
אמא|מתי כספי
אהבה בת עשרים|מתי כספי
ככה סתם|מתי כספי
לאט לאט|מתי כספי
שיר של יום חולין|מתי כספי
ימים לבנים|שמוליק קראוס
אני ושמחה|שמוליק קראוס
פרח|חיים משה
אהבת חיי|חיים משה
תן לי|שלמה גרוניך
שלום שלום|שלמה גרוניך
לאורך הים|עפרה חזה
שיר הפריחה|עפרה חזה
עוד חוזר הניגון|אריק איינשטיין
קח את הזמן|ריטה
שביל הבריחה|ריטה
עכשיו או לעולם לא|ריטה
ביום שאת לא כאן|ריטה
אחרי הכל|ריטה
הדרך ארוכה|ריטה
מתי|ריטה
אישה בורחת|ריטה
אל תוותרי|רמי קליינשטיין
זה הרגע|רמי קליינשטיין
נאמר כבר הכל|רמי קליינשטיין
ניצוץ|רמי קליינשטיין
אינך יכולה|אריאל זילבר
ברוש|אריאל זילבר
פתאום עכשיו|אריאל זילבר
רוצה לראות|אריאל זילבר
שיר הפרחה|אריאל זילבר
אנה|יהורם גאון
תפילה|עוזי חיטמן
אדון עולם|עוזי חיטמן
כאן נולדתי|עוזי חיטמן
בשנה הבאה|אילנית
אהבה ראשונה|אילנית
עוד לא אהבתי די|יהורם גאון
ארץ ישראל שלי|דתיה בן דור
מי שמאמין לא מפחד|אייל גולן
יש לי אותך|אייל גולן
ליבי|אייל גולן
תסתכלי לי בעיניים|אייל גולן
מלאך|אייל גולן
יוצאים לשמש|אייל גולן
עוד יום|שלמה ארצי
רק בגללך|מאיר בנאי
אחת ויחידה|מאיר בנאי
עוד מעט|מאיר בנאי
שמע ישראל|מאיר בנאי
פזמון ליקינתון|אריק איינשטיין
אני רוצה להיות|יהודית רביץ
בא לי לבכות|יהודית רביץ
אם תבואי אליי|יהודית רביץ
כל הכבוד|יהודית רביץ
לך לישון|יהודית רביץ
כמו רקדנית|קורין אלאל
הלב שלי|קורין אלאל
עכשיו מאוחר|קורין אלאל
עד סוף הקיץ|דני סנדרסון
גן עדן לנזירות|דני סנדרסון
דברים שאת לא יודעת|דני סנדרסון
מה עושות האיילות|אריק איינשטיין
תני לי עוד|אהוד בנאי
שמש בחורף|דני רובס
הדרך הביתה|דני רובס
את ואני והרוח|נתן אלתרמן
בלדה לחובש|שלמה ארצי
אהבה כזאת|שלמה ארצי
אבא|שלמה ארצי
אני עוד כאן|ברי סחרוף
למה לי לקחת ללב|ברי סחרוף
פרח הלוטוס|ברי סחרוף
טמבל|מוניקה סקס
יום חדש|ריקי גל
כשאת עצובה|אמיר בניון
בלי להתחשב|אמיר בניון
מתנה|אמיר בניון
עד שתבוא|הדג נחש
שיר הסטיקר|הדג נחש
לא מפחד|הדג נחש
מיזרחית|הדג נחש
אגדה|הדג נחש
אם תרצי|שלמה ארצי
אמא שלי|אריק לביא
ימי בנימינה|כוורת
כמו שאת|עברי לידר
זה לא אני|עברי לידר
מה אתה עושה|עברי לידר
אהבה חדשה|עברי לידר
לא מוותר|שלומי שבת
הייתי בגן עדן|שלומי שבת
יוצא לאור|שלומי שבת
החלום|שלומי שבת
לב זהב|שלומי שבת
אמרי לי|ישי ריבו
לשם|ישי ריבו
סיבה למסיבה|ישי ריבו
מעל הכל|ישי ריבו
הבייבי שלי|ששון שושן
בשבילך|דודו אהרון
כאב|דודו אהרון
אני מחכה|הראל מויאל
ילדה שלי|קובי אוז
תני לי|קובי אוז
שושנה|משה פרץ
אהובה|משה פרץ
כוס של ייאוש|משה פרץ
ניסים|שלמה ארצי
את כל השירים|נועה קירל
אמא|נועה קירל
טראבל|נועה קירל
כמו ילד|סטטיק ובן אל תבורי
טודה|סטטיק ובן אל תבורי
תגידו לה|סטטיק ובן אל תבורי
דרך ארוכה|אודיה
מעוף הציפור|אודיה
מה אכפת לך|אודיה
אמא אני|עדן בן זקן
אני ואתה|עדן בן זקן
רק ביחד|עדן בן זקן
רוקדת|עדן חסון
מלכה|עדן חסון
יחזור|עדן חסון
אם יש גן עדן|נתן גושן
שמש|נתן גושן
תמיד עדיף|נתן גושן
אהבה כמו שלנו|ששון איפרם שאולוב
מחכה לך|ששון איפרם שאולוב
עוד מעט|רביד פלוטניק
שלום|רביד פלוטניק
אדם|רביד פלוטניק
מאיה|מוקי
בלוז ישראלי|מוקי
יש לי חברה|מוקי
שבור לגזרים|אמיר דדון
אני והנשמה|אמיר דדון
גשם|אמיר דדון
שבע|שלמה ארצי
אנשים כמוני|ברי סחרוף
הימים הנפלאים|יהודית רביץ
אהבה בסוף הקיץ|דני סנדרסון
את חירותי|דודו טסה
לגעת באושר|דודו טסה
תוצאות רעות|דודו טסה
יש לי סיכוי|ארקדי דוכין
אתה ואני|ארקדי דוכין
חלומות|ארקדי דוכין
מי אוהב אותך יותר ממני|שלום חנוך
אהבה|שלום חנוך
מה שעובר עליי|עמיר בניון
ספר לי|אהוד מנור
אני גיטרה|אביתר בנאי
יפה שלי|אביתר בנאי
עונג שבת|אביתר בנאי
עד מתי|אביתר בנאי
נגיעה|אביתר בנאי
תשמרי על עצמך|יהונתן גפן
הילד הזה הוא אני|יהונתן גפן
עד מחר|אריק איינשטיין
לילה שקט|יהורם גאון
פרחים בקנה|אריק לביא
ההר|שולי רנד
נקודה טובה|שולי רנד
אור|שולי רנד
יש לי שיר|אהוד בנאי
אנחנו נשארים|מוניקה סקס
שיר הפרחים|אריאל זילבר
בתי בתי|שלמה ארצי
אנחנו קטנים|ברי סחרוף
האיש עם הכובע|אריק איינשטיין
הנה באה השמש|אריק איינשטיין
ירושלים|אריק איינשטיין
כלניות|שושנה דמארי
אמא אדמה|שלמה גרוניך
בכל זאת יש בה משהו|חוה אלברשטיין
אור כחול|אהוד בנאי
אדם בתוך עצמו|שלום חנוך
אל תלכי|שלמה ארצי
`;

const ENGLISH = `
*Let It Be|The Beatles
*Hotel California|Eagles
*Knockin' on Heaven's Door|Bob Dylan
*Creep|Radiohead
*Yellow|Coldplay
*Viva La Vida|Coldplay
*Fix You|Coldplay
*Perfect|Ed Sheeran
*Thinking Out Loud|Ed Sheeran
*Imagine|John Lennon
*Stand By Me|Ben E. King
*Wonderful Tonight|Eric Clapton
*Tears in Heaven|Eric Clapton
*Riptide|Vance Joy
*Someone Like You|Adele
*Hey There Delilah|Plain White T's
*Let Her Go|Passenger
*House of the Rising Sun|The Animals
*Brown Eyed Girl|Van Morrison
*Zombie|The Cranberries
*Losing My Religion|R.E.M.
*Free Fallin'|Tom Petty
*Take Me Home, Country Roads|John Denver
*Blowin' in the Wind|Bob Dylan
*The Sound of Silence|Simon & Garfunkel
*Counting Stars|OneRepublic
*Boulevard of Broken Dreams|Green Day
*Good Riddance (Time of Your Life)|Green Day
*Africa|Toto
*Wake Me Up|Avicii
*Shallow|Lady Gaga
*Sweet Child O' Mine|Guns N' Roses
*Ring of Fire|Johnny Cash
Hey Jude|The Beatles
Yesterday|The Beatles
Here Comes the Sun|The Beatles
Come Together|The Beatles
Something|The Beatles
Blackbird|The Beatles
In My Life|The Beatles
Help!|The Beatles
Twist and Shout|The Beatles
All You Need Is Love|The Beatles
While My Guitar Gently Weeps|The Beatles
Norwegian Wood|The Beatles
Eleanor Rigby|The Beatles
A Hard Day's Night|The Beatles
Can't Buy Me Love|The Beatles
I Want to Hold Your Hand|The Beatles
Ob-La-Di, Ob-La-Da|The Beatles
Wonderwall|Oasis
Don't Look Back in Anger|Oasis
Stop Crying Your Heart Out|Oasis
Champagne Supernova|Oasis
Wish You Were Here|Pink Floyd
Comfortably Numb|Pink Floyd
Another Brick in the Wall|Pink Floyd
Hallelujah|Leonard Cohen
Suzanne|Leonard Cohen
Hallelujah|Jeff Buckley
Ho Hey|The Lumineers
Ophelia|The Lumineers
Stubborn Love|The Lumineers
Clocks|Coldplay
The Scientist|Coldplay
Paradise|Coldplay
A Sky Full of Stars|Coldplay
Something Just Like This|The Chainsmokers
Photograph|Ed Sheeran
Shape of You|Ed Sheeran
Castle on the Hill|Ed Sheeran
The A Team|Ed Sheeran
Happier|Ed Sheeran
Bad Habits|Ed Sheeran
Shivers|Ed Sheeran
Hello|Adele
Rolling in the Deep|Adele
Make You Feel My Love|Adele
When We Were Young|Adele
Easy On Me|Adele
Set Fire to the Rain|Adele
Skyfall|Adele
Love Yourself|Justin Bieber
Sorry|Justin Bieber
Peaches|Justin Bieber
Stay|The Kid LAROI
Blinding Lights|The Weeknd
Save Your Tears|The Weeknd
Starboy|The Weeknd
Someone You Loved|Lewis Capaldi
Before You Go|Lewis Capaldi
All of Me|John Legend
Say You Won't Let Go|James Arthur
Impossible|James Arthur
Car's Outside|James Arthur
Demons|Imagine Dragons
Radioactive|Imagine Dragons
Believer|Imagine Dragons
Thunder|Imagine Dragons
Bad Liar|Imagine Dragons
Natural|Imagine Dragons
I'm Yours|Jason Mraz
Lucky|Jason Mraz
I Won't Give Up|Jason Mraz
Budapest|George Ezra
Shotgun|George Ezra
Paradise|George Ezra
Riptide|Vance Joy
Shut Up and Dance|Walk the Moon
Pompeii|Bastille
Heathens|Twenty One Pilots
Stressed Out|Twenty One Pilots
Ride|Twenty One Pilots
Royals|Lorde
Team|Lorde
Chasing Cars|Snow Patrol
Run|Snow Patrol
Mr. Brightside|The Killers
Somebody Told Me|The Killers
Human|The Killers
Use Somebody|Kings of Leon
Sex on Fire|Kings of Leon
Seven Nation Army|The White Stripes
Bad Romance|Lady Gaga
Poker Face|Lady Gaga
Always Remember Us This Way|Lady Gaga
Rolling Stone|The Rolling Stones
Wild Horses|The Rolling Stones
Angie|The Rolling Stones
Paint It Black|The Rolling Stones
Satisfaction|The Rolling Stones
Gimme Shelter|The Rolling Stones
Like a Rolling Stone|Bob Dylan
The Times They Are a-Changin'|Bob Dylan
Mr. Tambourine Man|Bob Dylan
Don't Think Twice, It's All Right|Bob Dylan
Make You Feel My Love|Bob Dylan
Mrs. Robinson|Simon & Garfunkel
Bridge Over Troubled Water|Simon & Garfunkel
The Boxer|Simon & Garfunkel
Scarborough Fair|Simon & Garfunkel
Cecilia|Simon & Garfunkel
Fast Car|Tracy Chapman
Give Me One Reason|Tracy Chapman
Dust in the Wind|Kansas
Stairway to Heaven|Led Zeppelin
Whole Lotta Love|Led Zeppelin
Bohemian Rhapsody|Queen
Love of My Life|Queen
We Will Rock You|Queen
We Are the Champions|Queen
Don't Stop Me Now|Queen
Crazy Little Thing Called Love|Queen
Somebody to Love|Queen
Under Pressure|Queen
Another One Bites the Dust|Queen
Heroes|David Bowie
Space Oddity|David Bowie
Starman|David Bowie
Life on Mars?|David Bowie
Let's Dance|David Bowie
Your Song|Elton John
Rocket Man|Elton John
Tiny Dancer|Elton John
Candle in the Wind|Elton John
I'm Still Standing|Elton John
Can You Feel the Love Tonight|Elton John
Piano Man|Billy Joel
Just the Way You Are|Billy Joel
Uptown Girl|Billy Joel
She's Always a Woman|Billy Joel
Vienna|Billy Joel
Born to Run|Bruce Springsteen
Dancing in the Dark|Bruce Springsteen
Streets of Philadelphia|Bruce Springsteen
The River|Bruce Springsteen
Born in the U.S.A.|Bruce Springsteen
Hurt|Johnny Cash
Jolene|Dolly Parton
9 to 5|Dolly Parton
I Will Always Love You|Whitney Houston
Purple Rain|Prince
Kiss|Prince
Billie Jean|Michael Jackson
Beat It|Michael Jackson
Man in the Mirror|Michael Jackson
Thriller|Michael Jackson
Black or White|Michael Jackson
Smooth Criminal|Michael Jackson
Heal the World|Michael Jackson
Like a Prayer|Madonna
La Isla Bonita|Madonna
Material Girl|Madonna
Every Breath You Take|The Police
Roxanne|The Police
Message in a Bottle|The Police
Fields of Gold|Sting
Shape of My Heart|Sting
Englishman in New York|Sting
With or Without You|U2
One|U2
I Still Haven't Found What I'm Looking For|U2
Beautiful Day|U2
Sunday Bloody Sunday|U2
Where the Streets Have No Name|U2
Sweet Home Alabama|Lynyrd Skynyrd
Free Bird|Lynyrd Skynyrd
Smoke on the Water|Deep Purple
Highway to Hell|AC/DC
Back in Black|AC/DC
Thunderstruck|AC/DC
Nothing Else Matters|Metallica
Enter Sandman|Metallica
The Unforgiven|Metallica
One|Metallica
November Rain|Guns N' Roses
Knockin' on Heaven's Door|Guns N' Roses
Patience|Guns N' Roses
Welcome to the Jungle|Guns N' Roses
Paradise City|Guns N' Roses
Don't Cry|Guns N' Roses
Smells Like Teen Spirit|Nirvana
Come as You Are|Nirvana
Heart-Shaped Box|Nirvana
The Man Who Sold the World|Nirvana
Lithium|Nirvana
About a Girl|Nirvana
Black|Pearl Jam
Alive|Pearl Jam
Jeremy|Pearl Jam
Last Kiss|Pearl Jam
Under the Bridge|Red Hot Chili Peppers
Californication|Red Hot Chili Peppers
Scar Tissue|Red Hot Chili Peppers
Otherside|Red Hot Chili Peppers
Snow (Hey Oh)|Red Hot Chili Peppers
Can't Stop|Red Hot Chili Peppers
Dani California|Red Hot Chili Peppers
Black Hole Sun|Soundgarden
Plush|Stone Temple Pilots
Interstate Love Song|Stone Temple Pilots
Iris|Goo Goo Dolls
Name|Goo Goo Dolls
Slide|Goo Goo Dolls
Basket Case|Green Day
Wake Me Up When September Ends|Green Day
21 Guns|Green Day
American Idiot|Green Day
Holiday|Green Day
Karma Police|Radiohead
No Surprises|Radiohead
High and Dry|Radiohead
Fake Plastic Trees|Radiohead
Street Spirit|Radiohead
Linger|The Cranberries
Dreams|The Cranberries
Ode to My Family|The Cranberries
Everybody Hurts|R.E.M.
Man on the Moon|R.E.M.
Drive|R.E.M.
Torn|Natalie Imbruglia
Ironic|Alanis Morissette
You Oughta Know|Alanis Morissette
Hand in My Pocket|Alanis Morissette
Head Over Feet|Alanis Morissette
Don't Speak|No Doubt
Bitter Sweet Symphony|The Verve
The Drugs Don't Work|The Verve
Lucky Man|The Verve
Song 2|Blur
Parklife|Blur
Tender|Blur
Common People|Pulp
Disco 2000|Pulp
Wonderful Life|Black
Mad World|Tears for Fears
Everybody Wants to Rule the World|Tears for Fears
Shout|Tears for Fears
Take On Me|a-ha
Sweet Dreams (Are Made of This)|Eurythmics
Don't You (Forget About Me)|Simple Minds
Livin' on a Prayer|Bon Jovi
It's My Life|Bon Jovi
Always|Bon Jovi
Bed of Roses|Bon Jovi
Wanted Dead or Alive|Bon Jovi
Summer of '69|Bryan Adams
Heaven|Bryan Adams
Please Forgive Me|Bryan Adams
(Everything I Do) I Do It for You|Bryan Adams
Have You Ever Seen the Rain|Creedence Clearwater Revival
Proud Mary|Creedence Clearwater Revival
Bad Moon Rising|Creedence Clearwater Revival
Fortunate Son|Creedence Clearwater Revival
Hotel California|Eagles
Take It Easy|Eagles
Desperado|Eagles
Lyin' Eyes|Eagles
Dreams|Fleetwood Mac
Landslide|Fleetwood Mac
Go Your Own Way|Fleetwood Mac
Everywhere|Fleetwood Mac
The Chain|Fleetwood Mac
Fire and Rain|James Taylor
You've Got a Friend|James Taylor
Carolina in My Mind|James Taylor
Harvest Moon|Neil Young
Heart of Gold|Neil Young
Old Man|Neil Young
Rockin' in the Free World|Neil Young
Teach Your Children|Crosby, Stills, Nash & Young
Big Yellow Taxi|Joni Mitchell
Both Sides Now|Joni Mitchell
A Case of You|Joni Mitchell
Father and Son|Cat Stevens
Wild World|Cat Stevens
Moonshadow|Cat Stevens
Peace Train|Cat Stevens
Morning Has Broken|Cat Stevens
Lady in Red|Chris de Burgh
Leaving on a Jet Plane|John Denver
Annie's Song|John Denver
American Pie|Don McLean
Vincent|Don McLean
Sound of Silence|Disturbed
Have You Ever Really Loved a Woman?|Bryan Adams
Layla|Derek and the Dominos
Cocaine|Eric Clapton
Change the World|Eric Clapton
Redemption Song|Bob Marley
No Woman, No Cry|Bob Marley
Three Little Birds|Bob Marley
Is This Love|Bob Marley
One Love|Bob Marley
Could You Be Loved|Bob Marley
Buffalo Soldier|Bob Marley
Stir It Up|Bob Marley
Get Up, Stand Up|Bob Marley
What a Wonderful World|Louis Armstrong
Can't Help Falling in Love|Elvis Presley
Love Me Tender|Elvis Presley
Suspicious Minds|Elvis Presley
Jailhouse Rock|Elvis Presley
Hound Dog|Elvis Presley
(Sittin' On) The Dock of the Bay|Otis Redding
My Girl|The Temptations
Lean on Me|Bill Withers
Ain't No Sunshine|Bill Withers
Lovely Day|Bill Withers
Let's Stay Together|Al Green
What's Going On|Marvin Gaye
Isn't She Lovely|Stevie Wonder
Superstition|Stevie Wonder
I Just Called to Say I Love You|Stevie Wonder
Hello|Lionel Richie
Easy|Commodores
Stayin' Alive|Bee Gees
How Deep Is Your Love|Bee Gees
More Than a Woman|Bee Gees
Massachusetts|Bee Gees
Dancing Queen|ABBA
Mamma Mia|ABBA
The Winner Takes It All|ABBA
Fernando|ABBA
Chiquitita|ABBA
Waterloo|ABBA
Knowing Me, Knowing You|ABBA
Take a Chance on Me|ABBA
Hotel California|The Eagles
Wind of Change|Scorpions
Still Loving You|Scorpions
Send Me an Angel|Scorpions
Here I Go Again|Whitesnake
Is This Love|Whitesnake
Total Eclipse of the Heart|Bonnie Tyler
Careless Whisper|George Michael
Faith|George Michael
Last Christmas|Wham!
Wake Me Up Before You Go-Go|Wham!
Hungry Like the Wolf|Duran Duran
Ordinary World|Duran Duran
Don't Stop Believin'|Journey
Open Arms|Journey
Faithfully|Journey
Eye of the Tiger|Survivor
I Want to Know What Love Is|Foreigner
Africa|Toto
Rosanna|Toto
Hold the Line|Toto
Every Rose Has Its Thorn|Poison
More Than Words|Extreme
To Be with You|Mr. Big
Wind Beneath My Wings|Bette Midler
The Rose|Bette Midler
Hey Soul Sister|Train
Drops of Jupiter|Train
Drive By|Train
Collide|Howie Day
You're Beautiful|James Blunt
Goodbye My Lover|James Blunt
1973|James Blunt
Bubbly|Colbie Caillat
Falling Slowly|Glen Hansard
Gravity|John Mayer
Slow Dancing in a Burning Room|John Mayer
Your Body Is a Wonderland|John Mayer
Daughters|John Mayer
Waiting on the World to Change|John Mayer
Banana Pancakes|Jack Johnson
Better Together|Jack Johnson
Upside Down|Jack Johnson
Sitting, Waiting, Wishing|Jack Johnson
Hey Ya!|OutKast
Use Somebody|Kings of Leon
Viva la Vida|Coldplay
Little Talks|Of Monsters and Men
Home|Edward Sharpe & the Magnetic Zeros
I Will Wait|Mumford & Sons
The Cave|Mumford & Sons
Little Lion Man|Mumford & Sons
Take Me to Church|Hozier
Cherry Wine|Hozier
Too Sweet|Hozier
Skinny Love|Bon Iver
Holocene|Bon Iver
Hold On|Alabama Shakes
Shake It Out|Florence + The Machine
Dog Days Are Over|Florence + The Machine
Can't Stop the Feeling!|Justin Timberlake
Mirrors|Justin Timberlake
Cry Me a River|Justin Timberlake
Just the Way You Are|Bruno Mars
When I Was Your Man|Bruno Mars
Grenade|Bruno Mars
Marry You|Bruno Mars
Talking to the Moon|Bruno Mars
Count on Me|Bruno Mars
Locked Out of Heaven|Bruno Mars
Uptown Funk|Mark Ronson
Die With A Smile|Lady Gaga
Leave the Door Open|Silk Sonic
Shake It Off|Taylor Swift
Love Story|Taylor Swift
You Belong with Me|Taylor Swift
Blank Space|Taylor Swift
All Too Well|Taylor Swift
Cardigan|Taylor Swift
Anti-Hero|Taylor Swift
Teardrops on My Guitar|Taylor Swift
Drivers License|Olivia Rodrigo
Good 4 U|Olivia Rodrigo
Vampire|Olivia Rodrigo
Traitor|Olivia Rodrigo
Happier Than Ever|Billie Eilish
Ocean Eyes|Billie Eilish
Bad Guy|Billie Eilish
What Was I Made For?|Billie Eilish
Lovely|Billie Eilish
Birds of a Feather|Billie Eilish
Flowers|Miley Cyrus
The Climb|Miley Cyrus
Wrecking Ball|Miley Cyrus
Party in the U.S.A.|Miley Cyrus
As It Was|Harry Styles
Sign of the Times|Harry Styles
Watermelon Sugar|Harry Styles
Adore You|Harry Styles
Story of My Life|One Direction
Night Changes|One Direction
Little Things|One Direction
What Makes You Beautiful|One Direction
Stitches|Shawn Mendes
Treat You Better|Shawn Mendes
Mercy|Shawn Mendes
Señorita|Shawn Mendes
Heather|Conan Gray
Ghost|Justin Bieber
Levitating|Dua Lipa
Don't Start Now|Dua Lipa
New Rules|Dua Lipa
Houdini|Dua Lipa
Halo|Beyoncé
Single Ladies (Put a Ring on It)|Beyoncé
If I Were a Boy|Beyoncé
Umbrella|Rihanna
Diamonds|Rihanna
Stay|Rihanna
Love the Way You Lie|Eminem
Lose Yourself|Eminem
Mockingbird|Eminem
See You Again|Wiz Khalifa
Sunflower|Post Malone
Circles|Post Malone
Congratulations|Post Malone
Old Town Road|Lil Nas X
Happy|Pharrell Williams
Get Lucky|Daft Punk
Titanium|David Guetta
Wake Me Up|Avicii
Hey Brother|Avicii
The Nights|Avicii
Levels|Avicii
Waiting for Love|Avicii
Faded|Alan Walker
Closer|The Chainsmokers
Don't Let Me Down|The Chainsmokers
Cheap Thrills|Sia
Chandelier|Sia
Titanium|Sia
Unstoppable|Sia
Firework|Katy Perry
Roar|Katy Perry
Teenage Dream|Katy Perry
Dark Horse|Katy Perry
Hot n Cold|Katy Perry
Toxic|Britney Spears
...Baby One More Time|Britney Spears
Everytime|Britney Spears
Complicated|Avril Lavigne
I'm with You|Avril Lavigne
Sk8er Boi|Avril Lavigne
When You're Gone|Avril Lavigne
Bring Me to Life|Evanescence
My Immortal|Evanescence
In the End|Linkin Park
Numb|Linkin Park
What I've Done|Linkin Park
Shadow of the Day|Linkin Park
Leave Out All the Rest|Linkin Park
Chop Suey!|System of a Down
Toxicity|System of a Down
Aerials|System of a Down
Best of You|Foo Fighters
Everlong|Foo Fighters
Times Like These|Foo Fighters
The Pretender|Foo Fighters
Learn to Fly|Foo Fighters
My Hero|Foo Fighters
Walk|Foo Fighters
Fix You|Coldplay
How to Save a Life|The Fray
You Found Me|The Fray
Over My Head (Cable Car)|The Fray
Apologize|OneRepublic
Secrets|OneRepublic
I Lived|OneRepublic
Love Runs Out|OneRepublic
Viva Forever|Spice Girls
Wannabe|Spice Girls
Torn|Ednaswap
Here Without You|3 Doors Down
Kryptonite|3 Doors Down
Photograph|Nickelback
How You Remind Me|Nickelback
Far Away|Nickelback
Rockstar|Nickelback
Savin' Me|Nickelback
It's Been Awhile|Staind
Bring Me Back to Life|Evanescence
Hey Jude|The Beatles
Let It Go|James Bay
Hold Back the River|James Bay
Scars|James Bay
Riptide|Vance Joy
Fire on Fire|Sam Smith
Stay with Me|Sam Smith
I'm Not the Only One|Sam Smith
Too Good at Goodbyes|Sam Smith
Writing's on the Wall|Sam Smith
Million Reasons|Lady Gaga
Rather Be|Clean Bandit
Love Me like You Do|Ellie Goulding
How Long Will I Love You|Ellie Goulding
Your Song|Ellie Goulding
Lego House|Ed Sheeran
Kiss Me|Ed Sheeran
Give Me Love|Ed Sheeran
Tenerife Sea|Ed Sheeran
Dive|Ed Sheeran
Afterglow|Ed Sheeran
Supermarket Flowers|Ed Sheeran
Perfect Symphony|Ed Sheeran
Heaven|Calum Scott
Dancing On My Own|Calum Scott
You Are the Reason|Calum Scott
Rewrite the Stars|Zac Efron
A Thousand Years|Christina Perri
Jar of Hearts|Christina Perri
Arms|Christina Perri
Everybody Talks|Neon Trees
Hey, Soul Sister|Train
Home|Michael Bublé
Everything|Michael Bublé
Haven't Met You Yet|Michael Bublé
Too Close|Alex Clare
Heart of Glass|Blondie
Call Me|Blondie
Dreams|The Cranberries
Wonderwall|Ryan Adams
Creep|Scala & Kolacny Brothers
Fields of Gold|Eva Cassidy
Over the Rainbow|Israel Kamakawiwo'ole
Somewhere Over the Rainbow|Israel Kamakawiwo'ole
Riptide|Grace VanderWaal
Bella Ciao|Manu Pilas
Despacito|Luis Fonsi
La Bamba|Ritchie Valens
Guantanamera|Celia Cruz
Volare|Gipsy Kings
Bamboléo|Gipsy Kings
Hotel California|Gipsy Kings
Je t'aime... moi non plus|Serge Gainsbourg
La Vie en rose|Édith Piaf
Non, je ne regrette rien|Édith Piaf
Ne me quitte pas|Jacques Brel
Con te partirò|Andrea Bocelli
Time to Say Goodbye|Andrea Bocelli
Caruso|Lucio Dalla
`;

export interface SeedSong {
  title: string;
  artist: string;
  lang: Lang;
  verified?: boolean;
}

function parse(text: string, lang: Lang): SeedSong[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes('|'))
    .map((line) => {
      const verified = line.startsWith('*');
      const [title, artist] = line.replace(/^\*/, '').split('|').map((s) => s.trim());
      return { title: title!, artist: artist!, lang, ...(verified ? { verified } : {}) };
    })
    .filter((s) => s.title && s.artist);
}

/** Seed songs, without duplicates (same normalized title + artist). */
export function seedSongs(): SeedSong[] {
  const seen = new Set<string>();
  return [...parse(HEBREW, 'he'), ...parse(ENGLISH, 'en')].filter((s) => {
    const key = `${normalizeText(s.artist)}|${normalizeText(s.title)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The pool never grows past this many seed songs. */
export const MAX_SEED_SONGS = 1500;
