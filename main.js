const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tagPattern = process.env.INPUT_PATTERN || '*';
const workingDirectory = process.env.INPUT_WORKINGDIRECTORY || undefined;
const fallback = process.env.INPUT_FALLBACK || '';
const useLsRemoteInput = (process.env.INPUT_USELSREMOTE || '').trim().toLowerCase() || 'false';
const useLsRemote = useLsRemoteInput === 'true';
const remote = process.env.INPUT_REMOTE || 'origin';
const skipInput = (process.env.INPUT_SKIP || '0').trim();
const reachableFrom = (process.env.INPUT_REACHABLEFROM || '').trim();

console.log('\x1b[33m%s\x1b[0m', 'Working directory: ', workingDirectory || '');

function fail(message, details) {
    if (details === undefined) {
        console.log('\x1b[31m%s\x1b[0m', message);
    } else {
        console.log('\x1b[33m%s\x1b[0m', message);
        console.log('\x1b[31m%s\x1b[0m', details);
    }
    process.exit(1);
}

// Runs git without a shell, so patterns and refs need no quoting.
function git(args, input) {
    return execFileSync('git', args, {
        cwd: workingDirectory,
        encoding: 'utf8',
        input,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
    });
}

function lines(output) {
    return output.split('\n').filter(Boolean);
}

function isShallowRepository() {
    return git(['rev-parse', '--is-shallow-repository']).trim() === 'true';
}

function writeOutputs(tag, timestamp) {
    console.log('\x1b[32m%s\x1b[0m', `Found tag: ${tag}`);
    console.log('\x1b[32m%s\x1b[0m', `Found timestamp: ${timestamp}`);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `timestamp=${timestamp}\n`);
}

// Fetch the remote's matching tags that aren't present locally yet. Tags that already exist locally are left alone,
// so a local tag that differs from the remote one doesn't make the fetch fail.
// In a shallow clone, tags on commits that aren't in the clone are fetched with --depth=1: only the tagged commit, not
// the history behind it. Tags on commits that are already in the clone are fetched without --depth, because --depth=1
// would turn those commits into new shallow boundaries and cut off the history behind them.
function fetchMissingRemoteTags() {
    // Without --refs, ls-remote also lists "<commit>\trefs/tags/<tag>^{}" for annotated tags: the commit they point at.
    const remoteTags = new Map();
    const tagObjects = new Map();
    for (const line of lines(git(['ls-remote', '--tags', '--quiet', remote]))) {
        const [objectName, ref] = line.split('\t');
        if (ref.endsWith('^{}')) {
            remoteTags.set(ref.slice(0, -3), objectName);
        } else {
            tagObjects.set(ref, objectName);
            if (!remoteTags.has(ref)) {
                remoteTags.set(ref, objectName);
            }
        }
    }
    const localTags = new Set(lines(git(['for-each-ref', '--format=%(refname)', 'refs/tags'])));
    const matchingTags = matchTags([...remoteTags.keys()]);
    const missingTags = matchingTags.filter((ref) => !localTags.has(ref));

    console.log('\x1b[33m%s\x1b[0m', `Found ${matchingTags.length} matching tag(s) on ${remote}, fetching ${missingTags.length}`);

    if (missingTags.length === 0) {
        return;
    }

    if (!isShallowRepository()) {
        fetchTags(missingTags, tagObjects, []);
        return;
    }

    // List the commits in the clone instead of asking for each tagged commit with cat-file. In a partial clone, which is
    // what actions/checkout makes for sparse-checkout, cat-file would download every missing commit with its history.
    const localCommits = new Set(lines(git(['rev-list', '--all'])));
    fetchTags(missingTags.filter((ref) => localCommits.has(remoteTags.get(ref))), tagObjects, []);
    fetchTags(missingTags.filter((ref) => !localCommits.has(remoteTags.get(ref))), tagObjects, ['--depth=1']);
}

// ls-remote matches patterns differently than for-each-ref does in findTag(), so let for-each-ref pick the tags here too.
// It never reads the tagged objects with this format, so a temporary repository with nothing but packed-refs is enough.
function matchTags(refs) {
    const gitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'get-previous-tag-'));
    try {
        fs.mkdirSync(path.join(gitDir, 'objects'));
        fs.mkdirSync(path.join(gitDir, 'refs'));
        fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
        fs.writeFileSync(path.join(gitDir, 'packed-refs'), refs.map((ref) => `${'1'.repeat(40)} ${ref}\n`).join(''));
        return lines(git([`--git-dir=${gitDir}`, 'for-each-ref', '--format=%(refname)', `refs/tags/${tagPattern}`]));
    } finally {
        fs.rmSync(gitDir, { recursive: true, force: true, maxRetries: 3 });
    }
}

// Fetches by object name: git compares every ref name in a refspec with every ref on the remote, which takes minutes with
// thousands of tags. The refspecs go through stdin because Windows limits a command line to 32767 characters.
function fetchTags(refs, objects, options) {
    if (refs.length === 0) {
        return;
    }

    git(['fetch', '--quiet', '--no-tags', '--no-prune-tags', '--no-write-fetch-head', '--no-recurse-submodules', ...options, '--stdin', remote], refs.map((ref) => `${objects.get(ref)}:${ref}\n`).join(''));
}

function findTag(skip) {
    const args = [
        'for-each-ref',
        '--sort=-refname',
        '--sort=-creatordate',
        `--count=${skip + 1}`,
        '--format=%(refname:lstrip=2)',
    ];
    if (reachableFrom !== '') {
        args.push(`--merged=${reachableFrom}`);
    }
    args.push(`refs/tags/${tagPattern}`);

    return lines(git(args))[skip];
}

if (!/^\d+$/.test(skipInput)) {
    fail(`The skip input must be a whole number of 0 or higher, got: ${skipInput}`);
}
const skip = Number(skipInput);

if (!['true', 'false'].includes(useLsRemoteInput)) {
    fail(`The useLsRemote input must be true or false, got: ${useLsRemoteInput}`);
}

// git would read a remote starting with - as an option, such as --upload-pack=<command>.
if (useLsRemote && remote.startsWith('-')) {
    fail(`The remote input can't start with a -, got: ${remote}`);
}

let tag;
let timestamp;
try {
    if (useLsRemote) {
        // ls-remote also runs outside a repository and then only says it doesn't know the remote. This gives the real error.
        git(['rev-parse', '--git-dir']);
        fetchMissingRemoteTags();
    }

    if (reachableFrom !== '' && isShallowRepository()) {
        console.log('::warning::reachableFrom is set but this is a shallow clone, tags outside the fetched history are not reachable. Use fetch-depth: 0 on actions/checkout.');
    }

    tag = findTag(skip);
    if (tag !== undefined) {
        timestamp = git(['log', '-1', '--format=%at', `refs/tags/${tag}`, '--']).trim();
    }
} catch (err) {
    fail('Could not find any tags because: ', err.stderr || err.message);
}

if (tag === undefined) {
    if (fallback === '') {
        fail('No fallback tag was provided and no tag was found.');
    }

    console.log('\x1b[33m%s\x1b[0m', 'Falling back to default tag');
    tag = fallback;
    timestamp = Math.floor(Date.now() / 1000);
}

writeOutputs(tag, timestamp);
