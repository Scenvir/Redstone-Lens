// A generic server fixture for tests/vanilla-smelter/machine.mjs. Run once
// with tracing, and again without the item callback or any per-tick scans.
import com.google.gson.Gson;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.*;
import net.minecraft.nbt.*;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.util.datafix.DataFixers;
import net.minecraft.util.datafix.fixes.References;
import net.minecraft.world.Container;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.structure.BoundingBox;

class Experiment implements AutoCloseable {
  record BlockAt(int[] pos, String spec) {}
  record Plan(int version, int[] pos, BlockAt[] blocks, String nbt, int ticks, int n,
              boolean trace, double[][] launches) {}
  final ServerLevel w;
  final Plan plan;
  final ArrayList<ChunkPos> chunks = new ArrayList<>();
  final LinkedHashMap<BlockPos, String> ovens = new LinkedHashMap<>();
  final PrintWriter trace, carpets;
  int warm, age = -1;
  int carpetCount;
  long start;
  final List<Double> samples = new ArrayList<>();

  Experiment(ServerLevel world, String[] args) throws IOException {
    w = world;
    plan = new Gson().fromJson(Files.readString(Path.of("plan.json")),Plan.class);
    trace = new PrintWriter("ovens.tsv");
    carpets = new PrintWriter("carpets.tsv");
    for(int x=0;x<4;x++)for(int z=0;z<4;z++) {
      chunks.add(new ChunkPos(x,z));
      w.setChunkForced(x,z,true);
      w.getChunk(x,z);
    }
  }
  static BlockPos pos(int[] p) { return new BlockPos(p[0],p[1],p[2]); }
  static String key(BlockPos p) { return p.getX()+","+p.getY()+","+p.getZ(); }
  void install() throws Exception {
    var blocks = w.registryAccess().lookupOrThrow(Registries.BLOCK);
    var palette = new HashMap<String,BlockState>();
    var file = Path.of("inputs.nbt");
    Files.write(file, Base64.getDecoder().decode(plan.nbt));
    var nbt = NbtIo.readCompressed(file,NbtAccounter.unlimitedHeap());
    for(var cell:plan.blocks) {
      var p = pos(cell.pos);
      if(!palette.containsKey(cell.spec))
        palette.put(cell.spec,BlockStateParser.parseForBlock(blocks,cell.spec,false).blockState());
      var b = palette.get(cell.spec);
      var chunk = w.getChunkAt(p);
      chunk.getSection(chunk.getSectionIndex(p.getY())).setBlockState(p.getX()&15,p.getY()&15,p.getZ()&15,b);
      if(b.hasBlockEntity())chunk.addAndRegisterBlockEntity(((EntityBlock)b.getBlock()).newBlockEntity(p,b));
      if(b.is(Blocks.FURNACE))ovens.put(p,null);
    }
    if(ovens.size()!=plan.n)throw new IllegalStateException("oven count");
    for(var cell:plan.blocks) {
      var p = pos(cell.pos);
      if(w.getBlockState(p)!=palette.get(cell.spec))throw new IllegalStateException("placement "+p);
      if(!nbt.contains(key(p)))continue;
      var raw = nbt.getCompoundOrEmpty(key(p));
      var tag = (CompoundTag)DataFixers.getDataFixer().update(References.BLOCK_ENTITY,
          new com.mojang.serialization.Dynamic<>(NbtOps.INSTANCE,raw),plan.version,5136).getValue();
      w.getBlockEntity(p).loadWithComponents(net.minecraft.world.level.storage.TagValueInput.create(net.minecraft.util.ProblemReporter.DISCARDING,w.registryAccess(),tag));
    }
    if(plan.trace)listen();
    if(plan.trace)sample();
  }
  void listen() throws Exception {
    var field = ServerLevel.class.getDeclaredField("entityManager");
    field.setAccessible(true);
    var manager = field.get(w);
    var hook = manager.getClass().getDeclaredField("callbacks");
    hook.setAccessible(true);
    var original = hook.get(manager);
    hook.set(manager,java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(),
      new Class<?>[]{hook.getType()},(proxy,m,args)-> {
        if(m.getName().equals("onCreated") && args[0] instanceof ItemEntity item) {
          var id = BuiltInRegistries.ITEM.getKey(item.getItem().getItem()).getPath();
          if(id.endsWith("_carpet")) {
            // Check the unmodified spawn first. In the controlled trial only,
            // share sub-block offsets, velocity and the item RNG's seed.
            var block = item.blockPosition();
            carpets.println((age+1)+"\t"+key(block)+"\t"+id);
            if(plan.launches != null) {
              var a = plan.launches[carpetCount++];
              if(!block.equals(BlockPos.containing(a[0],a[1],a[2])))
                throw new IllegalStateException("different carpet source: "+carpetCount);
              item.setPos(a[0],a[1],a[2]);
              item.setDeltaMovement(a[3],a[4],a[5]);
              item.getRandom().setSeed((long)a[6]);
            }
          }
        }
        return m.invoke(original,args);
      }));
  }
  void sample() {
    for(var row:ovens.entrySet()) {
      var p = row.getKey();
      var c = (Container)w.getBlockEntity(p);
      var s = new StringJoiner(" ");
      for(int slot=0;slot<3;slot++) {
        var stack = c.getItem(slot);
        if(!stack.isEmpty())s.add(slot+":"+BuiltInRegistries.ITEM.getKey(stack.getItem()).getPath()+"*"+stack.getCount());
      }
      var next = w.getBlockState(p).getValue(AbstractFurnaceBlock.LIT)+"\t"+s;
      if(!next.equals(row.getValue())) {
        trace.println(age+"\t"+key(p)+"\t"+next);
        row.setValue(next);
      }
    }
  }
  void beforeTick() {
    if(age>=0)return;
    if(++warm>10000)throw new IllegalStateException("chunks");
    if(warm<30||chunks.stream().anyMatch(c->!w.areEntitiesActuallyLoadedAndTicking(c)))return;
    if(w.getGameTime()%20!=0)return;
    age=0;
    try { install(); } catch(Exception e) { throw new RuntimeException(e); }
    var p = pos(plan.pos);
    var s = w.getBlockState(p);
    start = System.nanoTime();
    ((LeverBlock)s.getBlock()).pull(s,w,p,null);
  }
  // Clear only the local fixture's 4x4 chunk footprint in this disposable
  // server, including placed boxes, old pending ticks and scattered items.
  void reset() {
    var entities=new ArrayList<net.minecraft.world.entity.Entity>();
    for(var e:w.getAllEntities())entities.add(e);
    for(var e:entities)e.discard();
    w.getBlockTicks().clearArea(new BoundingBox(0,0,0,63,31,63));
    w.getFluidTicks().clearArea(new BoundingBox(0,0,0,63,31,63));
    for(var p:BlockPos.betweenClosed(0,0,0,63,31,63)) {
      var state=w.getBlockState(p);
      if(state.isAir())continue;
      if(state.hasBlockEntity())w.removeBlockEntity(p);
      var chunk=w.getChunkAt(p);
      chunk.getSection(chunk.getSectionIndex(p.getY())).setBlockState(
        p.getX()&15,p.getY()&15,p.getZ()&15,Blocks.AIR.defaultBlockState());
    }
    ovens.clear();
    age=-1;
    warm=0;
  }
  boolean step() {
    if(age<0)return false;
    ++age;
    if (age==600) {
      int lit=0;
      for(var p:ovens.keySet())if(w.getBlockState(p).getValue(AbstractFurnaceBlock.LIT))lit++;
      if(lit!=927)throw new IllegalStateException("inactive load: "+lit);
    }
    if(plan.trace)sample();
    if(age<plan.ticks)return false;
    if(plan.launches != null && carpetCount != plan.launches.length)
      throw new IllegalStateException("missing carpet launches");
    long elapsed=System.nanoTime()-start;
    if(!plan.trace)sample();
    samples.add(elapsed/1e6);
    try {
      Files.writeString(Path.of("elapsed.txt"),new Gson().toJson(samples));
    } catch(IOException e){throw new RuntimeException(e);}
    if(!plan.trace && samples.size()<5){reset();return false;}
    return true;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){trace.close();carpets.close();}
}
