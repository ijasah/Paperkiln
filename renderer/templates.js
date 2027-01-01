/* Extra starting points for the New project gallery. All text is our own. */
(() => {
  const t = (strings) => strings.raw[0].replace(/^\n/, '');
  const bib = t`
@article{example2024,
  title = {Title of the article},
  author = {Lastname, Firstname and Colleague, Another},
  journal = {Name of the Journal},
  volume = {12},
  number = {3},
  pages = {45--67},
  year = {2024}
}

@book{handbook2020,
  title = {Title of the book},
  author = {Writer, Some},
  publisher = {Name of the Publisher},
  year = {2020}
}
`;

  window.EXTRA_TEMPLATES = [
    {
      id: 'acm', group: 'Papers', name: 'ACM conference paper', folder: 'acm-paper', description: 'Two columns in the ACM format (acmart).',
      files: { 'references.bib': bib, 'main.tex': t`
\documentclass[sigconf,nonacm]{acmart}

\title{Title of the Paper}
\author{First Author}
\affiliation{%
  \institution{Your University}
  \city{City}
  \country{Country}}
\email{first.author@example.org}

\begin{document}

\begin{abstract}
Say what problem you solve, how you solve it, and the strongest result you have.
\end{abstract}

\keywords{first keyword, second keyword}

\maketitle

\section{Introduction}
State the problem and why it matters. End with a list of contributions.

\section{Related work}
Compare with earlier work, for example \cite{example2024}.

\section{Method}
Describe the approach in enough detail to repeat it.

\section{Results}
Table~\ref{tab:results} compares the two systems.

\begin{table}
  \caption{Accuracy on both test sets.}
  \label{tab:results}
  \begin{tabular}{lrr}
    \toprule
    System & Set A & Set B \\
    \midrule
    Baseline & 71.2 & 68.4 \\
    Ours & 78.9 & 75.1 \\
    \bottomrule
  \end{tabular}
\end{table}

\section{Conclusion}
Summarise what was learned and what is still open.

\bibliographystyle{ACM-Reference-Format}
\bibliography{references}

\end{document}
` },
    },
    {
      id: 'elsevier', group: 'Papers', name: 'Elsevier journal article', folder: 'elsevier-article', description: 'Manuscript layout for Elsevier journals (elsarticle).',
      files: { 'references.bib': bib, 'main.tex': t`
\documentclass[preprint,12pt]{elsarticle}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{booktabs}

\journal{Name of the Journal}

\begin{document}

\begin{frontmatter}
\title{Title of the Article}
\author[inst1]{First Author}
\author[inst2]{Second Author}
\affiliation[inst1]{organization={First University}, city={City}, country={Country}}
\affiliation[inst2]{organization={Second University}, city={City}, country={Country}}

\begin{abstract}
Give the purpose, the main results and the conclusion in one paragraph.
\end{abstract}

\begin{keyword}
first keyword \sep second keyword \sep third keyword
\end{keyword}
\end{frontmatter}

\section{Introduction}
\label{sec:intro}
Introduce the topic and cite earlier work \cite{example2024,handbook2020}.

\section{Theory}
The model is
\begin{equation}
  \frac{\partial u}{\partial t} = k \frac{\partial^2 u}{\partial x^2}.
  \label{eq:model}
\end{equation}

\section{Results and discussion}
Discuss what Eq.~\eqref{eq:model} predicts.

\section{Conclusions}
Say what the reader should remember.

\bibliographystyle{elsarticle-num}
\bibliography{references}

\end{document}
` },
    },
    {
      id: 'lncs', group: 'Papers', name: 'Springer LNCS paper', folder: 'lncs-paper', description: 'Proceedings paper in the Lecture Notes layout (llncs).',
      files: { 'references.bib': bib, 'main.tex': t`
\documentclass[runningheads]{llncs}
\usepackage[T1]{fontenc}
\usepackage{graphicx}

\begin{document}

\title{Title of the Contribution}
\author{First Author\inst{1} \and Second Author\inst{2}}
\authorrunning{F. Author and S. Author}
\institute{First University, City, Country\\
\email{first@example.org} \and
Second University, City, Country\\
\email{second@example.org}}

\maketitle

\begin{abstract}
Summarise the paper in 150 to 250 words.
\keywords{First keyword \and Second keyword.}
\end{abstract}

\section{Introduction}
Introduce the problem and cite related work \cite{example2024}.

\section{Approach}
\begin{theorem}
State the main result here.
\end{theorem}
\begin{proof}
Give the argument. \qed
\end{proof}

\section{Conclusion}
Close with the main finding.

\bibliographystyle{splncs04}
\bibliography{references}

\end{document}
` },
    },
    {
      id: 'revtex', group: 'Papers', name: 'Physics article (REVTeX)', folder: 'physics-article', description: 'Two columns for APS journals (revtex4-2).',
      files: { 'references.bib': bib, 'main.tex': t`
\documentclass[aps,prl,10pt,twocolumn,superscriptaddress]{revtex4-2}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}

\begin{document}

\title{Title of the Letter}
\author{First Author}
\affiliation{Department of Physics, Your University}
\author{Second Author}
\affiliation{Institute of Something Else}
\date{\today}

\begin{abstract}
State the result first, then the method that led to it.
\end{abstract}

\maketitle

\section{Introduction}
Start from what is known \cite{example2024}.

\section{Model}
We consider the Hamiltonian
\begin{equation}
  H = \sum_i \frac{p_i^2}{2m} + \sum_{i<j} V(r_{ij}).
\end{equation}

\section{Results}
Report the measured or computed quantities with their uncertainties.

\begin{acknowledgments}
Thank the people and agencies who helped.
\end{acknowledgments}

\bibliography{references}

\end{document}
` },
    },
    {
      id: 'thesis', group: 'Theses, reports and books', name: 'Thesis', folder: 'my-thesis', description: 'Title page, front matter and one file per chapter.',
      files: { 'references.bib': bib,
        'chapters/introduction.tex': t`
\chapter{Introduction}
\label{ch:introduction}

\section{Motivation}
Explain why the question matters.

\section{Research questions}
\begin{enumerate}
  \item What is the first question?
  \item What is the second question?
\end{enumerate}

\section{Outline}
Chapter~\ref{ch:methods} describes the methods and Chapter~\ref{ch:results} the results.
`, 'chapters/methods.tex': t`
\chapter{Methods}
\label{ch:methods}

Describe what you did and why it answers the questions in Chapter~\ref{ch:introduction}.
Earlier work used a similar approach \cite{example2024}.
`, 'chapters/results.tex': t`
\chapter{Results}
\label{ch:results}

\begin{table}[ht]
  \centering
  \caption{Main measurements.}
  \label{tab:main}
  \begin{tabular}{lrr}
    \toprule
    Condition & Mean & Deviation \\
    \midrule
    Control & 4.1 & 0.3 \\
    Treatment & 5.7 & 0.4 \\
    \bottomrule
  \end{tabular}
\end{table}

Table~\ref{tab:main} lists the main measurements.
`, 'chapters/conclusion.tex': t`
\chapter{Conclusion}

Answer the research questions one by one, then say what should be studied next.
`, 'main.tex': t`
\documentclass[12pt,a4paper,oneside]{report}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{microtype}
\usepackage[margin=2.5cm]{geometry}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{amsmath,amssymb}
\usepackage[hidelinks]{hyperref}
\linespread{1.3}

\newcommand{\thesistitle}{Title of the Thesis}
\newcommand{\thesisauthor}{Your Name}

\begin{document}

\begin{titlepage}
  \centering
  \vspace*{3cm}
  {\Huge\bfseries \thesistitle\par}
  \vspace{1.5cm}
  {\Large \thesisauthor\par}
  \vfill
  A thesis submitted for the degree of\\
  Master of Science\par
  \vspace{1cm}
  Department, University\par
  \vspace{0.5cm}
  Supervisor: Name of Supervisor\par
  \vspace{1cm}
  {\large \today\par}
\end{titlepage}

\pagenumbering{roman}

\chapter*{Abstract}
\addcontentsline{toc}{chapter}{Abstract}
Summarise the whole thesis on one page.

\chapter*{Acknowledgements}
\addcontentsline{toc}{chapter}{Acknowledgements}
Thank the people who helped.

\tableofcontents
\listoffigures
\listoftables

\clearpage
\pagenumbering{arabic}

\input{chapters/introduction}
\input{chapters/methods}
\input{chapters/results}
\input{chapters/conclusion}

\bibliographystyle{plain}
\bibliography{references}

\end{document}
` },
    },
    {
      id: 'lab', group: 'Theses, reports and books', name: 'Lab report', folder: 'lab-report', description: 'Aim, method, data with uncertainties, and a plot.',
      files: { 'main.tex': t`
\documentclass[11pt,a4paper]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage[margin=2.5cm]{geometry}
\usepackage{amsmath}
\usepackage{booktabs}
\usepackage{siunitx}
\usepackage{pgfplots}
\pgfplotsset{compat=1.16}

\title{Measuring $g$ with a Pendulum}
\author{Your Name \and Lab Partner}
\date{\today}

\begin{document}
\maketitle

\section{Aim}
To find the acceleration of free fall from the period of a simple pendulum.

\section{Theory}
For small swings the period $T$ and length $L$ are related by
\begin{equation}
  T^2 = \frac{4\pi^2}{g} L .
  \label{eq:period}
\end{equation}

\section{Data}
\begin{table}[ht]
  \centering
  \caption{Length and squared period.}
  \label{tab:data}
  \begin{tabular}{S[table-format=1.2]S[table-format=1.2]}
    \toprule
    {$L$ / \si{\metre}} & {$T^2$ / \si{\second\squared}} \\
    \midrule
    0.20 & 0.81 \\
    0.40 & 1.60 \\
    0.60 & 2.43 \\
    0.80 & 3.21 \\
    \bottomrule
  \end{tabular}
\end{table}

\begin{figure}[ht]
  \centering
  \begin{tikzpicture}
    \begin{axis}[width=0.7\linewidth, height=6cm, xlabel={$L$ / m}, ylabel={$T^2$ / s$^2$}, grid=major, legend pos=north west]
      \addplot[only marks] coordinates {(0.2,0.81) (0.4,1.60) (0.6,2.43) (0.8,3.21)};
      \addplot[domain=0:1] {4.02*x};
      \legend{Measured, Fit}
    \end{axis}
  \end{tikzpicture}
  \caption{The slope gives $4\pi^2/g$.}
  \label{fig:fit}
\end{figure}

\section{Result}
The slope in Figure~\ref{fig:fit} with Equation~\eqref{eq:period} gives
$g = \SI{9.8 \pm 0.2}{\metre\per\second\squared}$.

\section{Conclusion}
Compare with the accepted value and name the largest source of error.

\end{document}
` },
    },
    {
      id: 'homework', group: 'Teaching', name: 'Homework', folder: 'homework', description: 'Numbered problems with solutions and proofs.',
      files: { 'main.tex': t`
\documentclass[11pt]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage[margin=1in]{geometry}
\usepackage{amsmath,amssymb,amsthm}
\usepackage{enumitem}
\usepackage{fancyhdr}

\newcommand{\course}{Course 101}
\newcommand{\sheet}{Homework 1}
\newcommand{\student}{Your Name}

\pagestyle{fancy}
\fancyhf{}
\lhead{\course}
\chead{\sheet}
\rhead{\student}
\cfoot{\thepage}
\setlength{\headheight}{14pt}

\theoremstyle{definition}
\newtheorem{problem}{Problem}
\newenvironment{solution}{\begin{proof}[Solution]}{\end{proof}}

\begin{document}

\begin{problem}
Show that $\sqrt{2}$ is irrational.
\end{problem}
\begin{solution}
Suppose $\sqrt{2} = p/q$ in lowest terms. Then $p^2 = 2q^2$, so $p$ is even.
Write $p = 2r$. Then $q^2 = 2r^2$, so $q$ is even too, which contradicts the choice of $p/q$.
\end{solution}

\begin{problem}
Let $f(x) = x^2$.
\begin{enumerate}[label=(\alph*)]
  \item Find $f'(x)$.
  \item Evaluate $\int_0^1 f(x)\,dx$.
\end{enumerate}
\end{problem}
\begin{solution}
\begin{enumerate}[label=(\alph*)]
  \item $f'(x) = 2x$.
  \item $\displaystyle\int_0^1 x^2\,dx = \tfrac{1}{3}$.
\qedhere
\end{enumerate}
\end{solution}

\end{document}
` },
    },
    {
      id: 'exam', group: 'Teaching', name: 'Exam', folder: 'exam', description: 'Questions with points. Solutions appear with one switch.',
      files: { 'main.tex': t`
\documentclass[11pt,addpoints]{exam}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{amsmath,amssymb}

% Remove the % on the next line to print the solutions.
% \printanswers

\pagestyle{headandfoot}
\firstpageheader{Course 101}{Midterm Exam}{\today}
\runningheader{Course 101}{}{Page \thepage\ of \numpages}
\firstpagefooter{}{}{}
\runningfooter{}{}{}

\begin{document}

\begin{center}
  \fbox{\parbox{0.9\textwidth}{Answer all \numquestions\ questions. There are \numpoints\ points in total. Show your work.}}
\end{center}
\vspace{5mm}
\makebox[0.9\textwidth]{Name:\enspace\hrulefill}

\begin{questions}

\question[5]
Solve $x^2 - 5x + 6 = 0$.
\begin{solution}[3cm]
$(x-2)(x-3) = 0$, so $x = 2$ or $x = 3$.
\end{solution}

\question
Consider $f(x) = e^{2x}$.
\begin{parts}
  \part[3] Find $f'(x)$.
  \begin{solution}[2cm]
  $f'(x) = 2e^{2x}$.
  \end{solution}
  \part[2] Evaluate $f'(0)$.
  \begin{solution}[2cm]
  $f'(0) = 2$.
  \end{solution}
\end{parts}

\question[2]
Which number is prime?
\begin{choices}
  \choice 21
  \CorrectChoice 23
  \choice 27
\end{choices}

\end{questions}

\end{document}
` },
    },
    {
      id: 'poster', group: 'Talks and posters', name: 'Research poster', folder: 'research-poster', description: 'A0 portrait poster in two columns (tikzposter).',
      files: { 'main.tex': t`
\documentclass[25pt,a0paper,portrait]{tikzposter}
\usepackage[utf8]{inputenc}
\usepackage{amsmath}
\usepackage{booktabs}

\title{Title of the Poster}
\author{First Author, Second Author}
\institute{Department, University}
\usetheme{Simple}
\tikzposterlatexaffectionproofoff

\begin{document}
\maketitle

\block{Main result}{%
  \Large Put the one sentence you want people to remember here.
}

\begin{columns}
  \column{0.5}
  \block{Question}{Say what you wanted to find out and why it matters.}
  \block{Method}{%
    \begin{itemize}
      \item What you measured
      \item How you measured it
      \item How you analysed it
    \end{itemize}
  }

  \column{0.5}
  \block{Results}{%
    \centering
    \begin{tabular}{lrr}
      \toprule
      Group & Before & After \\
      \midrule
      A & 12.1 & 15.8 \\
      B & 11.9 & 12.3 \\
      \bottomrule
    \end{tabular}
  }
  \block{Conclusion}{Say what the result means and what comes next.}
\end{columns}

\block{Contact}{first.author@example.org}

\end{document}
` },
    },
    {
      id: 'letter', group: 'Letters and CVs', name: 'Formal letter', folder: 'formal-letter', description: 'Sender, recipient, opening and closing in the right places.',
      files: { 'main.tex': t`
\documentclass[11pt,a4paper]{letter}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage[margin=2.5cm]{geometry}

\signature{Your Name}
\address{Your Street 1 \\ 12345 City \\ you@example.org}

\begin{document}

\begin{letter}{Name of Recipient \\ Company \\ Their Street 2 \\ 54321 City}

\opening{Dear Name of Recipient,}

Say why you are writing in the first sentence.

Give the details the reader needs to act on your request.

Say what you would like to happen next, and by when.

\closing{Yours sincerely,}

\end{letter}

\end{document}
` },
    },
    {
      id: 'cover-letter', group: 'Letters and CVs', name: 'Cover letter', folder: 'cover-letter', description: 'One page to go with your resume.',
      files: { 'main.tex': t`
\documentclass[11pt,a4paper]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage[margin=2.5cm]{geometry}
\usepackage[hidelinks]{hyperref}
\pagestyle{empty}
\setlength{\parindent}{0pt}
\setlength{\parskip}{9pt}

\begin{document}

{\LARGE\bfseries Your Name}\\[2pt]
City \quad \href{mailto:you@example.org}{you@example.org} \quad +00 000 000 000

\vspace{2pt}\hrule\vspace{18pt}

\today

Hiring Manager\\
Name of Company\\
City

\textbf{Application for the position of Job Title}

Dear Hiring Manager,

Open with the position and the strongest reason you fit it.

Describe one project that shows the skill they ask for. Give a number: how much faster, cheaper or better it became.

Explain what draws you to this company in particular.

I would be glad to talk about how I can help your team.

Yours sincerely,

\vspace{24pt}
Your Name

\end{document}
` },
    },
  ];
})();
