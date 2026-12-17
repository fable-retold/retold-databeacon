/**
 * DataBeacon-SchemaIntrospector — PostgreSQL primary-key detection
 *
 * Runs only when a PostgreSQL server is reachable (the test/docker-compose.yml
 * postgres container on port 25389, or POSTGRES_TEST_* env vars); otherwise
 * every test skips.
 *
 *   npm run docker-test-up
 *   npx mocha test/DataBeacon-SchemaIntrospector-Postgres_tests.js -u tdd --exit
 *
 * @license MIT
 */

const Chai = require('chai');
const Expect = Chai.expect;

const libNet = require('net');
const libPG = require('pg');
const libPict = require('pict');
const libDataBeaconSchemaIntrospector = require('../source/services/DataBeacon-SchemaIntrospector.js');

const POSTGRES_HOST = process.env.POSTGRES_TEST_HOST || '127.0.0.1';
const POSTGRES_PORT = Number(process.env.POSTGRES_TEST_PORT || 25389);
const POSTGRES_USER = process.env.POSTGRES_TEST_USER || 'postgres';
const POSTGRES_PASSWORD = process.env.POSTGRES_TEST_PASSWORD || 'testpassword';
const POSTGRES_DATABASE = process.env.POSTGRES_TEST_DATABASE || 'chinook';

/**
 * @param {string} pHost
 * @param {number} pPort
 * @returns {Promise<boolean>}
 */
function isPortReachable(pHost, pPort)
{
	return new Promise((fResolve) =>
	{
		let tmpSocket = libNet.createConnection({ host: pHost, port: pPort });
		tmpSocket.setTimeout(1500);
		tmpSocket.on('connect', () =>
		{
			tmpSocket.destroy();
			fResolve(true);
		});
		tmpSocket.on('timeout', () =>
		{
			tmpSocket.destroy();
			fResolve(false);
		});
		tmpSocket.on('error', () =>
		{
			fResolve(false);
		});
	});
}

suite('DataBeacon-SchemaIntrospector — PostgreSQL primary keys', function ()
{
	this.timeout(30000);

	let _Pool = null;
	let _Introspector = null;
	let _NS = 'intro_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
	let _BookTable = _NS + 'Book';
	let _BookAuthorTable = _NS + 'BookAuthor';
	let _ArchiveSchema = _NS + '_archive';

	/**
	 * @param {string} pTableName
	 * @param {(pError: Error|null, pPrimaryKeyNames?: Array<string>) => void} fCallback
	 */
	let fPrimaryKeyNames = (pTableName, fCallback) =>
	{
		_Introspector._getIntrospector('PostgreSQL').describeTable({ pool: _Pool }, pTableName,
			(pError, pColumns) =>
			{
				if (pError)
				{
					return fCallback(pError);
				}
				return fCallback(null, pColumns.filter((pC) => pC.IsPrimaryKey).map((pC) => pC.Name));
			});
	};

	suiteSetup(function (fDone)
	{
		isPortReachable(POSTGRES_HOST, POSTGRES_PORT).then((pAvailable) =>
		{
			if (!pAvailable)
			{
				return fDone();
			}
			_Pool = new libPG.Pool({ host: POSTGRES_HOST, port: POSTGRES_PORT, user: POSTGRES_USER, password: POSTGRES_PASSWORD, database: POSTGRES_DATABASE });
			_Introspector = new libDataBeaconSchemaIntrospector(new libPict(), {}, 'DataBeaconSchemaIntrospector');
			// The archived copy is created in public and then moved, so it keeps
			// the same constraint name as the table recreated in its place.
			let tmpSQL = `
				CREATE SCHEMA "${_ArchiveSchema}";
				CREATE TABLE public."${_BookTable}" ("ID${_BookTable}" SERIAL PRIMARY KEY, "Title" VARCHAR(64));
				ALTER TABLE public."${_BookTable}" SET SCHEMA "${_ArchiveSchema}";
				CREATE TABLE public."${_BookTable}" ("ID${_BookTable}" SERIAL PRIMARY KEY, "Title" VARCHAR(64));
				CREATE TABLE public."${_BookAuthorTable}" ("IDBook" INTEGER, "IDAuthor" INTEGER, PRIMARY KEY ("IDBook", "IDAuthor"));
				ALTER TABLE public."${_BookAuthorTable}" SET SCHEMA "${_ArchiveSchema}";
				CREATE TABLE public."${_BookAuthorTable}" ("IDBook" INTEGER, "IDAuthor" INTEGER, PRIMARY KEY ("IDBook", "IDAuthor"));`;
			_Pool.query(tmpSQL, (pError) =>
			{
				return fDone(pError);
			});
		}).catch(fDone);
	});

	suiteTeardown(function (fDone)
	{
		if (!_Pool)
		{
			return fDone();
		}
		_Pool.query(`DROP SCHEMA IF EXISTS "${_ArchiveSchema}" CASCADE; DROP TABLE IF EXISTS public."${_BookTable}"; DROP TABLE IF EXISTS public."${_BookAuthorTable}";`,
			() =>
			{
				_Pool.end(() =>
				{
					fDone();
				});
			});
	});

	test('a single-column key is reported once when another schema holds a same-named table', function (fDone)
	{
		if (!_Pool)
		{
			this.skip();
		}
		fPrimaryKeyNames(_BookTable, (pError, pNames) =>
		{
			if (pError)
			{
				return fDone(pError);
			}
			Expect(pNames).to.deep.equal([`ID${_BookTable}`]);
			return fDone();
		});
	});

	test('a composite key keeps both of its columns, once each', function (fDone)
	{
		if (!_Pool)
		{
			this.skip();
		}
		fPrimaryKeyNames(_BookAuthorTable, (pError, pNames) =>
		{
			if (pError)
			{
				return fDone(pError);
			}
			Expect(pNames).to.deep.equal(['IDBook', 'IDAuthor']);
			return fDone();
		});
	});
});
