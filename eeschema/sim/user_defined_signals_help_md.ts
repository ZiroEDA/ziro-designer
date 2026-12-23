// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The User-defined Signals Syntax Help window's contents: `sim/user_defined_signals_help_md.h`,
 * whose Markdown is one paragraph and one code block, as ConvertMarkdown2Html writes them.
 *
 * [data]. KiCad generates that header from `user_defined_signals_help.md` and checks it in.
 */
export const USER_DEFINED_SIGNALS_HELP = `<p>SPICE functions:</p>

<pre><code>sqrt(x)
sin(x)
cos(x)
tan(x)
sinh(x)
cosh(x)
tanh(x)
asin(x)
acos(x)
atan(x)
asinh(x)
acosh(x)
atanh(x)
arctan(x)
exp(x)
ln(x)
log(x)
abs(x)
nint(x)
int(x)
floor(x)
ceil(x)
pow(x, y)
pwr(x, y)
min(x, y)
max(x, y)
sgn(x)
ternary_fcn(x, y, z)
gauss(nom, rvar, sigma)
agauss(nom, avar, sigma)
unif(nom, rvar)
aunif(nom, avar)
limit(nom, avar)
</code></pre>
`;
